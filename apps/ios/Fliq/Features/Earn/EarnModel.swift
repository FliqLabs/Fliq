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
    /// Dollars in the fliq balance, free to put in.
    private(set) var spendable: TokenAmount?

    /// `overview` and `spendable` start from what Home already read, so the screen opens filled in.
    init(
        api: any EarnAPI, dollar: any DollarAPI, transfers: DollarTransfers,
        overview: EarnOverview? = nil, spendable: TokenAmount? = nil
    ) {
        self.api = api
        self.dollar = dollar
        self.transfers = transfers
        self.overview = overview
        self.spendable = spendable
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

    /// Best rate first.
    var products: [EarnProduct] { (overview?.products ?? []).sorted { $0.rate > $1.rate } }
    var withMoney: [EarnProduct] { products.filter { $0.balance > .zero } }

    /// A move ready for its screen. Money goes in at the best rate, and comes out of the lender holding the most,
    /// unless one was picked.
    func move(_ direction: EarnDirection, product: EarnProduct? = nil) -> EarnMoveModel? {
        let choices = direction == .in ? products : withMoney
        let start = product ?? (direction == .in ? choices.first : choices.max { $0.balance < $1.balance })
        guard let start else { return nil }
        return EarnMoveModel(
            product: start, direction: direction, choices: choices, available: direction == .in ? spendable : nil,
            api: api, dollar: dollar, transfers: transfers
        )
    }
}

/// One move into or out of a product: the amount, Face ID, then following it until Solana confirms it.
@MainActor
@Observable
final class EarnMoveModel: Identifiable {
    enum Stage: Equatable { case amount, moving, done, failed }

    static let pollInterval: Duration = .milliseconds(500)
    static let pollAttempts = 200
    /// 20 seconds in, the screen says so and can be closed.
    static let slowAfter = 40

    private(set) var product: EarnProduct
    let direction: EarnDirection
    /// The lenders on show to pick from.
    let choices: [EarnProduct]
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
    private(set) var isSlow = false
    /// Set by "All": everything comes out, interest to the last fraction of a cent.
    private var everything = false
    private(set) var moved: TokenAmount?

    init(
        product: EarnProduct, direction: EarnDirection, choices: [EarnProduct] = [], available: TokenAmount? = nil,
        api: any EarnAPI, dollar: any DollarAPI, transfers: DollarTransfers
    ) {
        self.product = product
        self.direction = direction
        self.choices = choices
        self.api = api
        self.dollar = dollar
        self.transfers = transfers
        self.available = direction == .out ? product.balance : available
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
        var drafted = false
        do {
            let draft = try await api.draftMove(product: product.id, direction: direction, usd: amount, all: everything)
            moved = TokenAmount(decimalString: draft.usd) ?? amount
            drafted = true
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
            // Once approved, a lost reply can hide a move that went through: never promise it didn't.
            problem = drafted && approved
                ? "We lost the connection. Check your balance before trying again."
                : "That didn't go through. Nothing moved. Try again."
        }
    }

    private func follow(_ sendId: String) async {
        for attempt in 0..<Self.pollAttempts {
            if attempt == Self.slowAfter { isSlow = true }
            guard !Task.isCancelled else { return }
            if let status = try? await dollar.sendStatus(id: sendId) {
                if status.isConfirmed { stage = .done; return }
                if status.isFailed { stage = .failed; return }
            }
            try? await Task.sleep(for: Self.pollInterval)
        }
    }
}
