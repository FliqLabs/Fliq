import Foundation
import Observation

/// Money in from another wallet or exchange, on any network fliq reaches. USDC on Solana goes straight to the dollar
/// wallet's own address. Every other network gets a NEAR Intents address that turns what arrives into USDC in the
/// wallet. The person picks the network, as on Plasma, Binance and Phantom.
@MainActor
@Observable
final class DollarReceiveModel {
    enum Load: Equatable {
        case loading, ready, failed
    }

    private let api: any DollarAPI
    private let deposits: any DepositAPI

    private(set) var wallet: MoneyWallet?
    private(set) var sources: [DepositSource] = []
    private(set) var load: Load = .loading
    /// Starts on USDC on Solana: no address to reserve, no minimum, no fee.
    private(set) var source = DollarReceiveModel.solana
    private(set) var deposit: DepositAddress?
    private(set) var status: DepositStatus?
    private(set) var isReserving = false
    var problem: String?

    static let solana = DepositSource(tokenId: "usdc", chainId: "solana", group: .dollars, minimum: nil, etaSeconds: 30, toWallet: true)

    init(api: any DollarAPI, deposits: any DepositAPI) {
        self.api = api
        self.deposits = deposits
    }

    /// Dollars only, and never NEAR: the dollar wallet doesn't live there. Solana's USDC first, then fastest first.
    var networks: [DepositSource] {
        let listed = sources.filter { $0.group == .dollars && $0.available && !($0.tokenId == "usdc" && $0.chainId == "solana") }
            .map { source -> DepositSource in
                var copy = source
                copy.toWallet = true
                return copy
            }
        return [Self.solana] + listed.sorted { lhs, rhs in
            if lhs.tokenId != rhs.tokenId { return lhs.tokenId == "usdc" }
            return lhs.etaSeconds < rhs.etaSeconds
        }
    }

    var isSolana: Bool { source.id == Self.solana.id }

    /// What to send to, once known.
    var address: String? { isSolana ? wallet?.address : deposit?.address }

    var minimum: String {
        guard let minimum = isSolana ? nil : deposit?.minimum, minimum > .zero else { return "None" }
        return "\(Money.dollars(minimum)) \(source.token)"
    }

    var fee: String {
        guard !isSolana, let fee = deposit?.fee, fee > .zero else { return "Zero" }
        return "About $\(Money.dollars(fee))"
    }

    /// A NEAR Intents address takes one transfer before it closes. Solana's own address takes any number, forever.
    var note: String {
        if isSolana { return "Only USDC on Solana to this address. Anything else sent here can't be recovered." }
        let minutes = deposit.map { max(Int($0.reservedUntil.timeIntervalSinceNow / 60), 1) }
        let window = minutes.map { " within \($0) min" } ?? ""
        return "Send \(source.token) on \(source.chain) once\(window). It lands as dollars in your balance. Other tokens or networks can't be recovered."
    }

    var arrival: String? {
        guard let status, !isSolana else { return nil }
        switch status.stage {
        case .waiting: return nil
        case .seen, .bridging: return "Arriving. It lands in about \(source.eta.replacingOccurrences(of: "~", with: ""))."
        case .landed: return "Received. It's in your balance."
        case .underpaid: return "Less than the minimum arrived. Send the rest before the address closes."
        default: return "This one didn't go through. It's being returned."
        }
    }

    func start() async {
        load = .loading
        async let wallet = try? api.wallet()
        async let listed = try? deposits.sources()
        self.wallet = await wallet
        sources = await listed ?? []
        load = self.wallet == nil ? .failed : .ready
    }

    func pick(_ picked: DepositSource) async {
        source = picked
        deposit = nil
        status = nil
        problem = nil
        guard !isSolana else { return }
        isReserving = true
        defer { isReserving = false }
        do {
            deposit = try await deposits.reserve(picked, vault: "")
        } catch let refusal as DepositUnavailable {
            problem = refusal.message
        } catch {
            problem = "We couldn't get an address on \(picked.chain) just now. Try again, or pick another network."
        }
    }

    /// Follows a reserved address until its money lands or it closes. Leaving the screen stops only the watching.
    func follow() async {
        while !Task.isCancelled {
            if let deposit, !isSolana, status?.stage.isFinal != true {
                status = try? await deposits.status(of: deposit)
            }
            try? await Task.sleep(for: .seconds(5))
        }
    }
}
