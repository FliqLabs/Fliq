import Foundation
import Observation

/// Dollars from the balance to any Solana wallet. fliq pays the network fee; the passkey approves the exact send.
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
    var stage: Stage = .address
    var address: String
    var amountText = ""
    var balance: TokenAmount?
    var problem: String?
    var isWorking = false
    /// Set once Face ID approved, so the progress shows that step done.
    private(set) var approved = false
    private(set) var signature: String?

    init(api: any DollarAPI, transfers: DollarTransfers, address: String = "") {
        self.api = api
        self.transfers = transfers
        self.address = address.trimmingCharacters(in: .whitespacesAndNewlines)
    }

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
        if text.hasPrefix("0x") { return "That's a Base or Ethereum address. For now fliq sends to Solana wallets." }
        if SendAddress.isTron(text) { return "That's a Tron address. For now fliq sends to Solana wallets." }
        return SendAddress.problem(text, on: Self.solana)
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
        guard let amount, !isOverBalance, !isWorking else { return }
        isWorking = true
        problem = nil
        defer { isWorking = false }
        do {
            let draft = try await api.draftSend(to: .wallet(address: address), usd: amount)
            try await transfers.approve(draft) { [weak self] in
                await MainActor.run { self?.approved = true }
            }
            stage = .sending
            await follow(draft.sendId)
        } catch PasskeyError.cancelled {
            problem = nil
        } catch APIError.server(_, let detail) {
            problem = detail.message
        } catch APIError.refused(let refusal) {
            problem = refusal.error.message
        } catch TransferError.refused {
            stage = .failed
        } catch {
            problem = "We couldn't send it just now. Nothing left your balance. Try again."
        }
    }

    /// Follows the send until Solana confirms it or it fails. Leaving the screen stops only the watching.
    func follow(_ sendId: String) async {
        for _ in 0..<Self.pollAttempts {
            guard !Task.isCancelled else { return }
            if let status = try? await api.sendStatus(id: sendId) {
                signature = status.signature ?? signature
                if status.isConfirmed { stage = .done; return }
                if status.isFailed { stage = .failed; return }
            }
            try? await Task.sleep(for: Self.pollInterval)
        }
    }

    var explorer: URL? {
        signature.flatMap { Self.solana.explorer(transaction: $0) }
    }

    private static let solana = SendNetwork(chain: "solana", name: "Solana", minimum: "0.01", etaSeconds: 5, available: true)
}
