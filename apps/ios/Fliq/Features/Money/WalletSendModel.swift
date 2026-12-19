import Foundation
import Observation

/// Dollars from the balance to a wallet on any network fliq reaches. On Solana it goes straight from the wallet and fliq
/// pays the fee. On another network NEAR Intents carries it across, and what arrives is shown before Face ID.
@MainActor
@Observable
final class WalletSendModel {
    enum Stage: Equatable {
        case address, amount, sending, done, failed
    }

    static let pollInterval: Duration = .milliseconds(500)
    /// A Solana send lands in seconds, or fails once its blockhash expires after about a minute and a half.
    static let pollAttempts = 200

    private let api: any DollarAPI
    private let transfers: DollarTransfers
    private let sends: (any SendsAPI)?
    private let wallets: WalletBook?
    /// The network the address is on. A Solana or Tron address picks its own; an 0x address works on several, so the
    /// person picks, starting on Base.
    var chain: WalletChain = .solana
    /// Set once a send to another network is drafted: what lands there after the swap.
    private(set) var receives: String?
    private(set) var receivesToken = "USDC"
    private(set) var crossingTx: String?
    var stage: Stage = .address
    var address: String
    var amountText = ""
    var balance: TokenAmount?
    var problem: String?
    var isWorking = false
    /// Set once Face ID approved, so the progress shows that step done.
    private(set) var approved = false
    private(set) var signature: String?
    /// The send's id in Activity, once drafted.
    private(set) var sendId: String?
    /// Shows the send crossing and then follows it at the top of Home. Without it the progress stays on this screen.
    @ObservationIgnored var flight: MoneyInFlight?
    /// Puts Home back, called once the animation covers the screen.
    @ObservationIgnored var onTaken: () -> Void = {}

    init(api: any DollarAPI, transfers: DollarTransfers, sends: (any SendsAPI)? = nil, wallets: WalletBook? = nil, address: String = "", chain: WalletChain? = nil) {
        self.api = api
        self.transfers = transfers
        self.sends = sends
        self.wallets = wallets
        self.address = address.trimmingCharacters(in: .whitespacesAndNewlines)
        if let chain, chain != .near { self.chain = chain } else { detectChain() }
    }

    /// True for an 0x address: the same address is valid on Base, Arbitrum, Polygon, Ethereum and BNB Chain.
    var needsNetworkChoice: Bool { SendAddress.isEVM(address.trimmingCharacters(in: .whitespacesAndNewlines)) }

    /// Picks the network from the address as it is pasted or typed.
    func detectChain() {
        let text = address.trimmingCharacters(in: .whitespacesAndNewlines)
        if SendAddress.isEVM(text) {
            if !WalletChain.evm.contains(chain) { chain = .base }
        } else if let guessed = WalletChain.guess(text), guessed != .near {
            chain = guessed
        }
    }

    var isCrossing: Bool { chain != .solana }

    var amount: TokenAmount? {
        guard let value = TokenAmount(decimalString: amountText), value > .zero else { return nil }
        return value
    }

    var isOverBalance: Bool {
        guard let amount, let balance else { return false }
        return amount > balance
    }

    var shortAddress: String { SendAddress.short(address) }

    /// Answers while the user pastes. The API checks again, including token accounts.
    var addressProblem: String? {
        let text = address.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty { return nil }
        if text.hasSuffix(".near") { return "That's a NEAR address. Send to a fliq name instead, or paste an address on another network." }
        if !SendAddress.isEVM(text), !SendAddress.isTron(text), text.hasPrefix("0x") || text.hasPrefix("T") {
            return SendAddress.problem(text, on: chain.network)
        }
        if WalletChain.guess(text) == nil, !SendAddress.isEVM(text) {
            return "That isn't a wallet address we know. Copy it again from the wallet."
        }
        return SendAddress.problem(text, on: chain.network)
    }

    var isBelowMinimum: Bool {
        guard let amount else { return false }
        return amount < chain.minimum
    }

    var minimumNote: String? {
        isBelowMinimum ? "The smallest send to \(chain.name) is $\(Money.dollars(chain.minimum))." : nil
    }

    var canContinue: Bool { !address.isEmpty && addressProblem == nil }

    func loadBalance() async {
        guard let value = try? await api.balance(), let usd = TokenAmount(decimalString: value.usd) else { return }
        balance = usd
    }

    func paste(_ text: String?) {
        guard let text else { return }
        address = text.trimmingCharacters(in: .whitespacesAndNewlines)
        problem = nil
        detectChain()
    }

    /// Saved wallets this flow can reach, most recently sent to first.
    var savedWallets: [SavedWallet] {
        (wallets?.saved ?? []).filter { $0.network.map { $0 != .near } ?? false }
    }

    /// Addresses sent to before that were never named.
    var recentWallets: [RecentWallet] {
        (wallets?.unnamedRecent ?? []).filter { $0.network.map { $0 != .near } ?? false }
    }

    /// Name of the saved wallet this send goes to, if it has one.
    var walletName: String? { wallets?.wallet(chain: chain.rawValue, address: address)?.label }

    /// A saved or recent wallet goes straight to the amount with its network set.
    func pick(address picked: String, chain pickedChain: WalletChain) {
        address = picked
        chain = pickedChain
        problem = nil
        toAmount()
    }

    /// After a send to an address with no name, the app offers to name it, as Cash App and Revolut do.
    private(set) var offersToSave = false

    /// Nil when it was saved, otherwise what to tell the user.
    func saveWallet(named label: String) async -> String? {
        guard let wallets else { return nil }
        if let problem = WalletAddress.labelProblem(label) { return problem.isEmpty ? "Give it a name." : problem }
        let input = SavedWalletInput(label: label.trimmingCharacters(in: .whitespacesAndNewlines), chain: chain.rawValue, address: address, token: chain.token)
        do {
            try await wallets.save(input)
            wallets.markSent(chain: input.chain, address: input.address)
            offersToSave = false
            return nil
        } catch {
            return WalletSaveError.message(error)
        }
    }

    func skipSaving() { offersToSave = false }

    private func landed() {
        stage = .done
        wallets?.remember(chain: chain.rawValue, address: address)
        offersToSave = wallets.map { $0.wallet(chain: chain.rawValue, address: address) == nil } ?? false
    }

    func toAmount() {
        guard canContinue else { return }
        address = address.trimmingCharacters(in: .whitespacesAndNewlines)
        problem = nil
        stage = .amount
    }

    func backToAddress() {
        problem = nil
        stage = .address
    }

    func type(_ typed: String) -> String {
        amountText = AmountTyping.clean(typed, previous: amountText)
        problem = nil
        return amountText
    }

    func sendAll() {
        guard let balance else { return }
        amountText = balance.decimalString
        problem = nil
    }

    func send() async {
        guard let amount, !isOverBalance, !isBelowMinimum, !isWorking else { return }
        isWorking = true
        problem = nil
        var trip: MoneyInFlight.Trip?
        defer { isWorking = false }
        do {
            let draft = try await api.draftSend(to: .wallet(address: address, chain: chain.rawValue), usd: amount)
            if draft.crossingId != nil {
                receives = draft.receive.amount
                receivesToken = draft.receive.currency
            }
            sendId = draft.sendId
            trip = MoneyInFlight.Trip(self)
            try await transfers.approve(draft) { [weak self, trip] in
                await self?.signed(trip)
            }
            stage = .sending
            if let trip {
                await flight?.accept(trip.id)
                if flight != nil { onTaken() }
            }
            leavesSolanaOnly = draft.crossingId != nil
            await follow(draft.sendId)
            if leftSolana, let crossing = draft.crossingId { await followCrossing(crossing) }
            if let trip { await land(trip) }
            return
        } catch PasskeyError.cancelled {
            problem = nil
        } catch APIError.server(_, let detail) {
            problem = detail.message
        } catch APIError.refused(let refusal) {
            problem = refusal.error.message
        } catch TransferError.refused {
            stage = .failed
        } catch {
            // Approved, then the answer was lost: it may have gone out. Follow it rather than offer a second swipe.
            if approved, let sendId {
                stage = .sending
                if let trip {
                    await flight?.accept(trip.id)
                    if flight != nil { onTaken() }
                }
                await follow(sendId)
                if let trip { await land(trip) }
                return
            }
            problem = "We couldn't send it just now. Nothing left your balance. Try again."
        }
        // Refused: back to this screen, which says why.
        if let trip { flight?.cancel(trip.id) }
        approved = false
    }

    private func signed(_ trip: MoneyInFlight.Trip?) {
        approved = true
        if let trip { flight?.begin(trip) }
    }

    private func land(_ trip: MoneyInFlight.Trip) async {
        switch stage {
        case .done: await flight?.finish(trip.id, .sent)
        case .failed: await flight?.finish(trip.id, leftSolana ? .returned : .failed)
        default: flight?.lose(trip.id)
        }
    }

    /// Follows the send until Solana confirms it or it fails. Leaving the screen stops only the watching.
    func follow(_ sendId: String) async {
        for _ in 0..<Self.pollAttempts {
            guard !Task.isCancelled else { return }
            if let status = try? await api.sendStatus(id: sendId) {
                signature = status.signature ?? signature
                if status.isConfirmed {
                    // A send to another network is not done when it leaves Solana: the crossing follows.
                    if leavesSolanaOnly { leftSolana = true } else { landed() }
                    return
                }
                if status.isFailed { stage = .failed; return }
            }
            try? await Task.sleep(for: Self.pollInterval)
        }
    }

    private var leavesSolanaOnly = false
    private(set) var leftSolana = false

    /// True while a send to another network has left the balance and is crossing over.
    private(set) var isCrossingOver = false

    /// After the USDC leaves Solana, NEAR Intents swaps it and delivers on the other network, in about half a minute.
    func followCrossing(_ id: String) async {
        guard let sends else { return }
        stage = .sending
        isCrossingOver = true
        defer { isCrossingOver = false }
        for _ in 0..<150 {
            guard !Task.isCancelled else { return }
            if let send = try? await sends.send(id: id) {
                if let tx = send.destinationTx { crossingTx = tx }
                switch send.state {
                case .delivered: landed(); return
                case .refunded, .failed, .expired: stage = .failed; return
                case .awaiting, .moving: break
                }
            }
            try? await Task.sleep(for: .seconds(2))
        }
    }

    var explorer: URL? {
        if isCrossing { return crossingTx.flatMap { chain.network.explorer(transaction: $0) } }
        return signature.flatMap { Self.solana.explorer(transaction: $0) }
    }

    private static let solana = SendNetwork(chain: "solana", name: "Solana", minimum: "0.01", etaSeconds: 5, available: true)
}
