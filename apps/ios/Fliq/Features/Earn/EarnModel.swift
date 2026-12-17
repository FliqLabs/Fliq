import Foundation
import Observation

/// The Earn screen: what is in each product, what it has earned, and today's rates.
@MainActor
@Observable
final class EarnModel {
    let api: any EarnAPI
    let dollar: any DollarAPI
    let transfers: DollarTransfers
    private(set) var overview: EarnOverview?
    /// When `overview` was read: the live balance climbs from here.
    private(set) var loadedAt = Date()
    private(set) var failed = false
    /// Dollars free to spend, the other side of the split.
    private(set) var spendable: TokenAmount?
    /// The lender new money goes to. Unset means the best rate today.
    var preferredId: String?

    init(api: any EarnAPI, dollar: any DollarAPI, transfers: DollarTransfers) {
        self.api = api
        self.dollar = dollar
        self.transfers = transfers
    }

    func load() async {
        do {
            async let balance = try? dollar.balance()
            overview = try await api.overview()
            loadedAt = .now
            if let usd = await balance.flatMap({ TokenAmount(decimalString: $0.usd) }) { spendable = usd }
            failed = false
        } catch {
            // The last figures stay on screen; only a first load that fails says so.
            failed = overview == nil
        }
    }

    var products: [EarnProduct] { overview?.products ?? [] }
    var withMoney: [EarnProduct] { products.filter { $0.balance > .zero } }
    var preferred: EarnProduct? { products.first { $0.id == preferredId } ?? bestForDeposit }
    /// Where "Earn more" starts: the best rate. The person can switch in the sheet.
    var bestForDeposit: EarnProduct? { products.max { $0.rate < $1.rate } }
    /// Where "Move to balance" starts: the product holding the most.
    var largestHolding: EarnProduct? { withMoney.max { $0.balance < $1.balance } }
}

/// One move into or out of a product: the amount, Face ID, then following it until Solana confirms it.
@MainActor
@Observable
final class EarnMoveModel {
    enum Stage: Equatable { case amount, moving, done, failed }

    static let pollInterval: Duration = .milliseconds(500)
    static let pollAttempts = 200

    private(set) var product: EarnProduct
    let direction: EarnDirection
    /// What the person can switch between in the sheet.
    var choices: [EarnProduct] = []
    private let api: any EarnAPI
    private let dollar: any DollarAPI
    private let transfers: DollarTransfers
    var stage: Stage = .amount
    var amountText = ""
    /// Dollars free to put in, or what is in the product to take out.
    private(set) var available: TokenAmount?
    var problem: String?
    private(set) var isWorking = false
    private(set) var approved = false
    /// Set by "All": everything comes out, interest to the last fraction of a cent.
    private var everything = false
    private(set) var moved: TokenAmount?

    init(product: EarnProduct, direction: EarnDirection, api: any EarnAPI, dollar: any DollarAPI, transfers: DollarTransfers) {
        self.product = product
        self.direction = direction
        self.api = api
        self.dollar = dollar
        self.transfers = transfers
        if direction == .out { available = product.balance }
    }

    var amount: TokenAmount? {
        guard let value = TokenAmount(decimalString: amountText), value > .zero else { return nil }
        return value
    }

    var isOverAvailable: Bool {
        guard let amount, let available else { return false }
        return amount > available
    }

    var canMove: Bool { amount != nil && !isOverAvailable }

    func loadAvailable() async {
        if direction == .out {
            if let fresh = try? await api.overview().products.first(where: { $0.id == product.id }) { available = fresh.balance }
            return
        }
        if let balance = try? await dollar.balance(), let usd = TokenAmount(decimalString: balance.usd) { available = usd }
    }

    /// Switches lender before moving. Taking out, what is available is what that lender holds.
    func choose(_ next: EarnProduct) {
        guard next.id != product.id, !isWorking else { return }
        product = next
        problem = nil
        if direction == .out {
            available = next.balance
            everything = false
        }
    }

    func type(_ typed: String) -> String {
        amountText = AmountTyping.clean(typed, previous: amountText)
        everything = false
        problem = nil
        return amountText
    }

    func useAll() {
        guard let available, available > .zero else { return }
        // Shown to the cent; "all" takes out the fractions too.
        amountText = TokenAmount(baseUnits: available.baseUnits / 10_000 * 10_000).decimalString
        everything = direction == .out
        problem = nil
    }

    func move() async {
        guard let amount, !isOverAvailable, !isWorking else { return }
        isWorking = true
        problem = nil
        defer { isWorking = false }
        do {
            let draft = try await api.draftMove(product: product.id, direction: direction, usd: amount, all: everything)
            moved = TokenAmount(decimalString: draft.usd) ?? amount
            try await transfers.approve(draft) { [weak self] in
                await MainActor.run { self?.approved = true }
            }
            stage = .moving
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
            problem = "That didn't go through. Nothing moved. Try again."
        }
    }

    private func follow(_ sendId: String) async {
        for _ in 0..<Self.pollAttempts {
            guard !Task.isCancelled else { return }
            if let status = try? await dollar.sendStatus(id: sendId) {
                if status.isConfirmed { stage = .done; return }
                if status.isFailed { stage = .failed; return }
            }
            try? await Task.sleep(for: Self.pollInterval)
        }
    }
}
