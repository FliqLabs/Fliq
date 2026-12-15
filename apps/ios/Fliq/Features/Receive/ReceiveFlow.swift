import Foundation
import Observation

/// Receive: pick a currency, then its network, then show the address and watch for the money.
@MainActor
@Observable
final class ReceiveFlow {
    var pollInterval: Duration = .seconds(3)

    private(set) var sources: [DepositSource] = []
    private(set) var isLoading = false
    var source: DepositSource?
    private(set) var deposit: DepositAddress?
    private(set) var status: DepositStatus?
    private(set) var isReserving = false
    private(set) var errorMessage: String?
    /// Sources the API refused to open an address for this session, with its reason.
    private(set) var unavailable: [String: String] = [:]
    /// A short note after a source dropped out because the server refused it.
    private(set) var notice: String?

    /// The user's fliq name, which is also their direct NEAR address.
    let name: String?

    private let api: any DepositAPI
    private let vault: VaultStore
    private let vaultAccount: String
    let network: NearNetwork

    init(api: any DepositAPI, vault: VaultStore, vaultAccount: String, name: String? = nil, network: NearNetwork = .mainnet) {
        self.api = api
        self.vault = vault
        self.vaultAccount = vaultAccount
        self.name = name
        self.network = network
    }

    /// Only what can work right now: nothing the API marks unavailable or refused this session, and on testnet only
    /// the user's own NEAR account.
    var offered: [DepositSource] {
        sources.filter { source in
            source.available && unavailable[source.id] == nil && (network.receivesFromOtherChains || source.isDirect)
        }
    }

    /// The one way to receive when there is no choice to make, so the pickers can be skipped.
    var onlyOption: DepositSource? {
        offered.count == 1 ? offered.first : nil
    }

    /// Everything this network could take, working or not, so the pickers can show what is coming soon.
    var listed: [DepositSource] {
        sources.filter { network.receivesFromOtherChains || $0.isDirect }
    }

    /// One row per token, grouped the way Choose currency shows them. USDC on NEAR is one of USDC's networks.
    var currencies: [(group: DepositSource.Group, tokens: [String])] {
        [DepositSource.Group.dollars, .bitcoin, .coins].compactMap { group in
            var tokens: [String] = []
            for source in listed where (source.isDirect ? .dollars : source.group) == group && !tokens.contains(source.tokenId) {
                tokens.append(source.tokenId)
            }
            return tokens.isEmpty ? nil : (group, tokens)
        }
    }

    /// One logo per chain the user can receive from, NEAR last since it has its own row.
    var chainImages: [String] {
        var seen: [String] = []
        for source in listed where !source.isDirect && !seen.contains(source.chainImage) { seen.append(source.chainImage) }
        return seen
    }

    func networks(for token: String) -> [DepositSource] {
        offered.filter { $0.tokenId == token }.sorted { lhs, rhs in
            if lhs.isDirect != rhs.isDirect { return lhs.isDirect }
            return lhs.etaSeconds < rhs.etaSeconds
        }
    }

    /// The working networks first, then the ones coming soon.
    func choices(for token: String) -> [DepositSource] {
        networks(for: token) + listed.filter { $0.tokenId == token && !offered.contains($0) }
    }

    func reason(unavailable source: DepositSource) -> String? {
        guard source.available else { return "Coming soon" }
        return unavailable[source.id]
    }

    /// What reaches the vault once the deposit is seen; nil until then.
    var landing: TokenAmount? {
        if let landed = status?.landed { return landed }
        // A coin is counted in coins until it is swapped; its dollar amount is only known once it lands.
        guard let deposit, !deposit.source.isSwapped, let received = status?.received else { return nil }
        return deposit.landing(received)
    }

    /// A free Render instance takes most of a minute to wake, so a first failure is tried once more before it shows.
    func loadSources() async {
        guard sources.isEmpty, !isLoading else { return }
        isLoading = true
        defer { isLoading = false }
        for attempt in 1...2 {
            do {
                sources = try await api.sources()
                errorMessage = nil
                return
            } catch {
                errorMessage = Self.message(for: error)
                if attempt == 1, !Task.isCancelled { try? await Task.sleep(for: retryDelay) }
            }
        }
    }

    var retryDelay: Duration = .seconds(2)

    private static func message(for error: Error) -> String {
        switch error {
        case APIError.server(status: 401, _), APIError.unexpected(status: 401):
            "Sign in again to continue."
        case APIError.server(let status, let detail):
            "The server said no (\(status)): \(detail.message)"
        case let error as URLError where error.code == .timedOut:
            "fliq's server is waking up. Try again in a moment."
        case is URLError:
            "No connection to fliq. Check your internet and try again."
        default:
            "Couldn't read where you can receive from. Try again."
        }
    }

    func reserve(_ source: DepositSource) async -> Bool {
        guard !isReserving else { return false }
        self.source = source
        isReserving = true
        defer { isReserving = false }
        do {
            deposit = try await api.reserve(source, vault: vaultAccount)
            status = nil
            errorMessage = nil
            return true
        } catch let refusal as DepositUnavailable {
            unavailable[source.id] = refusal.message
            notice = "\(source.title) isn't available right now."
            return false
        } catch {
            errorMessage = DepositFailure.message(for: error)
            return false
        }
    }

    /// Send once to a deposit address: what the screen says while it is open.
    static let sendOnce = "Send once to this address. For another deposit, get a new address."
    /// What the screen says once the address has taken its transfer.
    static let usedUp = "Received. This address is used up."

    /// True once the address on screen has taken its one transfer. From then on it is not shown, copied or shared,
    /// and the only way on is a new address. Never true for the user's own NEAR account, which takes any number.
    var addressRetired: Bool {
        guard let deposit, !deposit.source.isDirect else { return false }
        return status?.addressUsedUp ?? false
    }

    func secondsLeft(at date: Date) -> Int {
        guard let deposit else { return 0 }
        return max(0, Int(deposit.reservedUntil.timeIntervalSince(date)))
    }

    /// Polls until the deposit is in the vault or given back, then credits the balance once.
    func track() async {
        guard let deposit, deposit.depositId != nil || deposit.isDemo else { return }
        while !(status?.stage.isFinal ?? false), !Task.isCancelled {
            try? await Task.sleep(for: pollInterval)
            guard let next = try? await api.status(of: deposit) else { continue }
            // A new address may have been reserved while this answer was on its way: it must not take the old status.
            guard self.deposit == deposit else { return }
            status = next
            if next.stage == .landed, let landing { vault.credit(landing) }
            showLive(next, deposit: deposit)
        }
    }

    /// Once the money is seen it shows in the Dynamic Island and on the Lock Screen, so the user can leave.
    private func showLive(_ next: DepositStatus, deposit: DepositAddress) {
        guard next.stage >= .seen, let landing else { return }
        let attributes = MoneyActivityAttributes(
            kind: .deposit,
            refId: deposit.depositId ?? "demo-\(deposit.address)",
            amount: "$\(Money.dollars(landing))",
            from: deposit.source.title,
            to: "Your balance",
            fromMark: deposit.source.chainImage,
            toMark: "fliq"
        )
        LiveMoney.shared.show(attributes, LiveMoney.deposit(next, chain: deposit.source.chainId), final: next.stage.isFinal)
    }
}

extension ReceiveFlow: Identifiable {}
