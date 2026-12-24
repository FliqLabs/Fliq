import Foundation
import Observation
import Security

@MainActor
@Observable
final class PayFlow {
    static let pollInterval: Duration = .seconds(1.5)

    let recipient: AccountEntry
    var saveAccount = false
    var verified: VerifiedAccount? { recipient.verified }
    var currency: Currency { recipient.country.currency }

    /// The currency the keypad types in. `amountText` is always in this unit.
    enum AmountUnit { case dollars, local }

    private(set) var unit: AmountUnit = .dollars
    private(set) var amountText = ""
    private(set) var rate: Rate?

    private(set) var quote: Quote?
    private(set) var quoteExpiresAt: Date?
    private(set) var isQuoting = false

    private(set) var payout: Payout?
    private(set) var sentAt: Date?
    private(set) var isSending = false

    private(set) var errorMessage: String?

    private let api: any FliqAPI
    private let activity: ActivityStore?
    private let vault: VaultStore?
    private let transfers: (any VaultTransfers)?

    private let accounts: AccountBook?
    let signing: SigningAccess

    /// `startsInLocal` opens the keypad in the bank's currency: set when the owner shows their balance in a local currency.
    init(api: any FliqAPI, activity: ActivityStore? = nil, vault: VaultStore? = nil, accounts: AccountBook? = nil, transfers: (any VaultTransfers)? = nil, startsInLocal: Bool = false, recovery: (any AccountRecovering)? = nil, passkey: PasskeySource = .system) {
        unit = startsInLocal ? .local : .dollars
        signing = SigningAccess(recovery: recovery, passkey: passkey)
        self.transfers = transfers
        self.accounts = accounts
        self.api = api
        self.activity = activity
        self.vault = vault
        recipient = AccountEntry(api: api)
    }

    // MARK: Amount

    var amount: TokenAmount? {
        switch unit {
        case .dollars:
            return TokenAmount(decimalString: amountText)
        case .local:
            guard let rate, let typed = Double(amountText) else { return nil }
            return Money.cost(ofLocal: typed, at: rate.rate)
        }
    }
    var available: TokenAmount { vault?.balance ?? .zero }
    /// More than the vault holds. A flow without a vault (previews) never blocks.
    var isOverBalance: Bool {
        guard vault != nil, let amount else { return false }
        return amount > available
    }

    /// The quote's fees in dollars, rounded up to the cent. The API gives them in the bank currency's minor units.
    var fees: TokenAmount? { quote.flatMap(Self.fees(of:)) }

    private static func fees(of quote: Quote) -> TokenAmount? {
        guard quote.rateBeforeFees > 0 else { return nil }
        let cents = (Double(quote.fees.total) / quote.rateBeforeFees - 1e-6).rounded(.up)
        return TokenAmount(baseUnits: Int64(max(cents, 0)) * Self.cent)
    }

    /// The most the vault can send once fees are kept back, down to the cent. The API's own figure wins: it keeps back
    /// up to $0.25 for Paycrest's network fee, which the quote's fees leave out, and refuses a payout without it.
    var mostWithFees: TokenAmount? {
        quote.flatMap(mostSendable(by:))
    }

    private func mostSendable(by quote: Quote) -> TokenAmount? {
        let units: Int64
        if let most = quote.mostSendable {
            units = most.baseUnits
        } else if let fees = Self.fees(of: quote) {
            units = available.baseUnits - fees.baseUnits
        } else {
            return nil
        }
        return TokenAmount(baseUnits: max(0, units / Self.cent) * Self.cent)
    }

    /// The quoted amount and its fees come to more than the vault holds. A flow without a vault never blocks.
    var isOverBalanceWithFees: Bool {
        guard vault != nil, let quote else { return false }
        if let debit = quote.debit { return debit.baseUnits > available.baseUnits }
        guard let fees else { return false }
        return quote.amount.baseUnits + fees.baseUnits > available.baseUnits
    }

    /// Cashes out the most the vault can cover instead, with a fresh quote.
    func useMostWithFees() async {
        guard let most = mostWithFees, most > .zero else { return }
        fill(most)
        _ = await fetchQuote()
    }

    private func fill(_ amount: TokenAmount) {
        unit = .dollars
        amountText = Self.text(amount)
        errorMessage = nil
        partnerMost = nil
        isMax = false
    }

    var overBalanceWithFeesMessage: String? {
        guard isOverBalanceWithFees, let mostWithFees else { return nil }
        return "With fees, the most you can cash out is $\(Money.dollars(mostWithFees))."
    }

    private static let cent = TokenAmount.base / 100
    /// Kept back by Max until the API says what the fees really are.
    static let maxReserveCents: Int64 = 2

    /// Fills in the most that will actually go through, in dollars: the vault less every fee the API will take, so
    /// Confirm never meets a refusal. The balance less two cents shows at once and is corrected when the quote answers.
    ///
    /// The dollar wallet has no such figure to ask for before there is an order, and the vault's own answer there is $0.
    /// So it keeps back a little more than the partner takes, and the amount stays as filled.
    func useMax() async {
        if dollar != nil {
            fill(mostFromWallet(keepingCents: 3, orPerMille: 5))
            isMax = true
            return
        }
        let first = TokenAmount(baseUnits: max(0, available.baseUnits / Self.cent - Self.maxReserveCents) * Self.cent)
        fill(first)
        guard first > .zero, let quote = try? await api.quote(QuoteRequest(token: .usdc, currency: currency, amount: first)),
              let most = mostSendable(by: quote), amountText == Self.text(first) else { return }
        fill(min(most, first))
    }

    /// The amount came from Max, so it can be brought down if the partner's fee turns out higher. Typing ends it.
    private var isMax = false

    /// The partner took $0.024 on $6.50 (17 Dec 2026).
    private func mostFromWallet(keepingCents cents: Int64, orPerMille share: Int64) -> TokenAmount {
        let whole = available.baseUnits / Self.cent
        let kept = max(cents, (whole * share + 999) / 1_000)
        return TokenAmount(baseUnits: max(0, whole - kept) * Self.cent)
    }

    private static func text(_ amount: TokenAmount) -> String {
        let cents = amount.baseUnits / cent
        return cents % 100 == 0 ? "\(cents / 100)" : "\(cents / 100)." + String(format: "%02lld", cents % 100)
    }

    var estimatedReceive: Int? {
        guard let amount, let rate else { return nil }
        if unit == .local, let typed = Double(amountText) { return Int(typed) }
        return Money.estimate(amount, at: rate.rate)
    }

    var canSwitchUnit: Bool { rate != nil }

    /// Types in the other currency from here on, carrying the amount across at the shown rate.
    func switchUnit() {
        guard canSwitchUnit else { return }
        switch unit {
        case .dollars:
            let carried = amountText.isEmpty ? "" : estimatedReceive.map(String.init) ?? ""
            unit = .local
            amountText = carried
        case .local:
            var carried = amountText.isEmpty ? "" : amount?.decimalString ?? ""
            if carried.hasSuffix(".00") { carried.removeLast(3) }
            unit = .dollars
            amountText = carried
        }
    }

    func loadRate() async {
        guard rate?.currency != currency else { return }
        rate = try? await api.rate(.usdc, currency)
        // Without a rate a local amount can't be priced, so the keypad goes back to dollars rather than stall.
        if rate == nil, unit == .local {
            unit = .dollars
            amountText = ""
        }
    }

    @discardableResult
    func enterAmount(_ typed: String) -> String {
        amountText = AmountTyping.clean(typed, previous: amountText)
        errorMessage = nil
        partnerMost = nil
        isMax = false
        return amountText
    }

    // MARK: Quote and send

    func fetchQuote() async -> Bool {
        guard let amount, amount > .zero else { return false }
        if let dollar { return await draftCashOut(amount, with: dollar) }
        isQuoting = true
        defer { isQuoting = false }
        do {
            let quote = try await api.quote(QuoteRequest(token: .usdc, currency: currency, amount: amount))
            self.quote = quote
            quoteExpiresAt = .now.addingTimeInterval(TimeInterval(quote.expiresIn))
            errorMessage = overBalanceWithFeesMessage
            return errorMessage == nil
        } catch {
            errorMessage = "No quote right now. Try again in a moment."
            return false
        }
    }

    func secondsLeft(at date: Date) -> Int {
        guard let quoteExpiresAt else { return 0 }
        return max(0, Int(quoteExpiresAt.timeIntervalSince(date).rounded(.up)))
    }

    /// A cash-out the API registered but the payer has not signed yet. Tapping Send again signs this one instead of
    /// asking for another. The API releases an unsigned one after three minutes, so it is only reused well before that.
    private var unsigned: (quoteId: String, account: Account, payout: Payout, at: Date)?
    static let unsignedReuse: TimeInterval = 120

    /// `onSigned` runs the moment Face ID has passed, before the send is handed over. Only the dollar wallet can tell.
    func send(onSigned: @escaping @Sendable () async -> Void = {}) async -> Bool {
        guard let quote, let verified, !isSending else { return false }
        if let overBalanceWithFeesMessage {
            errorMessage = overBalanceWithFeesMessage
            return false
        }
        if let dollar {
            // The dollar wallet never falls through to the vault's payout below.
            guard let dollarDraft else { return false }
            return await sendCashOut(dollarDraft, quote: quote, to: verified, with: dollar, onSigned: onSigned)
        }
        isSending = true
        defer { isSending = false }
        do {
            let account = Account(bank: verified.bank, number: verified.number)
            let created: Payout
            if let unsigned, unsigned.quoteId == quote.quoteId, unsigned.account == account, Date.now.timeIntervalSince(unsigned.at) < Self.unsignedReuse {
                created = unsigned.payout
            } else {
                created = try await api.createPayout(PayoutRequest(quoteId: quote.quoteId, to: verified), idempotencyKey: UUID().uuidString)
                unsigned = (quote.quoteId, account, created, .now)
            }
            // A cash-out from the vault moves only once the payer signs the vault's payout for this order.
            let transfers = transfers
            _ = try await signing.signing { try await transfers?.release(created) }
            unsigned = nil
            payout = created
            sentAt = .now
            if let payout {
                activity?.record(payout, at: sentAt ?? .now)
                vault?.debit(payout.amount)
                showLive(payout, to: verified)
                if saveAccount { accounts?.save(verified) }
            }
            errorMessage = nil
            signing.linkPasskeyLater()
            return true
        } catch APIError.refused(let refusal) {
            errorMessage = refusal.error.message
            return false
        } catch APIError.server(_, let detail) {
            errorMessage = "\(detail.message) Nothing moved."
            return false
        } catch TransferError.refused(let reason) {
            unsigned = nil
            errorMessage = "The vault refused it: \(reason). Nothing moved."
            return false
        } catch TransferError.stillPending {
            unsigned = nil
            errorMessage = "Your balance hasn't confirmed yet. Check Activity in a minute before trying again."
            return false
        } catch {
            if let failure = SignFailure(error) {
                errorMessage = failure.message
            } else {
                // A cancelled Face ID moved nothing; Send asks again for the same cash-out.
                errorMessage = SignFailure.isCancel(error) ? nil : "The payout didn't start. Nothing moved."
            }
            return false
        }
    }

    /// The cash-out in the Dynamic Island and on the Lock Screen, so the user never waits on this screen.
    private func showLive(_ payout: Payout, to account: VerifiedAccount) {
        let attributes = MoneyActivityAttributes(
            kind: .payout,
            refId: payout.payoutId,
            amount: "$\(Money.dollars(payout.amount))",
            from: "Balance",
            to: LiveMoney.bankLine(institution: account.institution, number: account.number),
            fromMark: "fliq",
            toMark: account.logoKey.map { "Bank-\($0)" }
        )
        LiveMoney.shared.show(attributes, LiveMoney.payout(payout.state), final: payout.state.isFinal)
    }

    /// Polls until the payout reaches a final state. Only a bank reference counts as paid.
    func track() async {
        if let dollar { return await trackCashOut(with: dollar) }
        while let current = payout, !current.state.isFinal, !Task.isCancelled {
            try? await Task.sleep(for: Self.pollInterval)
            if let next = try? await api.payout(id: current.payoutId) {
                payout = next
                activity?.record(next)
                if let verified { showLive(next, to: verified) }
                if next.state == .refunded, current.state != .refunded { vault?.credit(next.amount) }
            }
        }
    }

    // MARK: Dollar wallet

    /// Set when the account's money is in its dollar wallet: a cash-out is a send the passkey approves.
    private var dollar: DollarTransfers? { transfers as? DollarTransfers }
    private var dollarDraft: DollarSendDraft?
    private var cashOutId: String?
    /// How long a drafted cash-out is offered before Review asks for a fresh one.
    static let draftLifetime = 120

    private func draftCashOut(_ amount: TokenAmount, with dollar: DollarTransfers) async -> Bool {
        guard let verified else { return false }
        isQuoting = true
        defer { isQuoting = false }
        do {
            let recipientId = try await serverId(for: verified)
            var amount = amount
            let draft: DollarSendDraft
            do {
                draft = try await dollar.api.draftSend(to: .bank(recipientId: recipientId), usd: amount)
            } catch where isMax && Self.isShort(error) {
                amount = mostFromWallet(keepingCents: 25, orPerMille: 20)
                guard amount > .zero else { throw error }
                fill(amount)
                draft = try await dollar.api.draftSend(to: .bank(recipientId: recipientId), usd: amount)
            } catch where isMax && Self.partnerMost(error).map({ $0 > .zero && $0 < amount }) == true {
                amount = Self.partnerMost(error) ?? amount
                fill(amount)
                isMax = true
                draft = try await dollar.api.draftSend(to: .bank(recipientId: recipientId), usd: amount)
            }
            // The account was changed while this was drafting: Confirm must never show one account and pay another.
            guard self.verified == verified else { return false }
            dollarDraft = draft
            quote = Self.quote(from: draft, amount: amount, currency: currency)
            quoteExpiresAt = .now.addingTimeInterval(TimeInterval(Self.draftLifetime))
            errorMessage = overBalanceWithFeesMessage
            return errorMessage == nil
        } catch APIError.refused(let refusal) {
            errorMessage = refusal.error.message
        } catch APIError.server(_, let detail) {
            errorMessage = detail.message
            partnerMost = detail.partnerMost
        } catch {
            errorMessage = "No quote right now. Try again in a moment."
        }
        return false
    }

    /// The most a payout partner takes in one order right now, when the typed amount was more. Offered as one tap.
    private(set) var partnerMost: TokenAmount?

    func usePartnerMost() async -> Bool {
        guard let most = partnerMost, most > .zero else { return false }
        fill(most)
        return await fetchQuote()
    }

    private static func partnerMost(_ error: any Error) -> TokenAmount? {
        if case APIError.server(_, let detail) = error { return detail.partnerMost }
        return nil
    }

    /// The balance doesn't cover the amount and its fee.
    private static func isShort(_ error: any Error) -> Bool {
        switch error {
        case APIError.server(_, let detail): detail.code == "insufficient_balance"
        case APIError.refused(let refusal): refusal.error.code == "insufficient_balance"
        default: false
        }
    }

    /// The dollar wallet pays saved accounts by their server id, so a new account is saved there first.
    private func serverId(for account: VerifiedAccount) async throws -> String {
        if let id = account.recipientId { return id }
        let input = RecipientInput(bank: account.bank, number: account.number, country: (account.country ?? .ng).rawValue)
        return try await api.saveRecipient(input).recipientId
    }

    private func sendCashOut(_ draft: DollarSendDraft, quote: Quote, to account: VerifiedAccount, with dollar: DollarTransfers, onSigned: @escaping @Sendable () async -> Void) async -> Bool {
        isSending = true
        defer { isSending = false }
        let signed = Signed()
        do {
            try await dollar.approve(draft) {
                await signed.mark()
                await onSigned()
            }
            dollarDraft = nil
            cashOutId = draft.cashOutId
            let made = Self.payout(from: draft, quote: quote, to: account)
            payout = made
            sentAt = .now
            activity?.record(made, at: .now)
            vault?.debit(quote.debit ?? made.amount)
            if saveAccount { accounts?.save(account) }
            errorMessage = nil
            return true
        } catch APIError.refused(let refusal) {
            errorMessage = refusal.error.message
        } catch APIError.server(_, let detail) {
            errorMessage = "\(detail.message) Nothing moved."
            // The network refused this one for good: only a new quote can go on.
            if detail.code == "chain_unavailable" { quoteExpiresAt = .now }
        } catch TransferError.refused {
            errorMessage = "It didn't go through. Nothing moved."
            quoteExpiresAt = .now
        } catch {
            if SignFailure.isCancel(error) {
                errorMessage = nil
            } else if await signed.isMarked {
                // Approved, then the connection dropped: it may have gone, so nobody is told that it didn't.
                errorMessage = "We lost the connection after you approved it. Check Activity before trying again."
            } else {
                errorMessage = "The payout didn't start. Nothing moved."
            }
        }
        return false
    }

    private actor Signed {
        private(set) var isMarked = false
        func mark() { isMarked = true }
    }

    /// Follows an approved cash-out until the bank is paid or it closes, keeping the receipt and Activity current.
    private func trackCashOut(with dollar: DollarTransfers) async {
        guard let cashOutId else { return }
        while let current = payout, !current.state.isFinal, !Task.isCancelled {
            try? await Task.sleep(for: Self.pollInterval)
            guard let cashOut = try? await dollar.api.cashOut(id: cashOutId), cashOut.payoutState != current.state else { continue }
            let next = current.moved(to: cashOut.payoutState, bankReference: cashOut.fiatReference)
            payout = next
            activity?.record(next)
            if next.state == .refunded { vault?.credit(next.amount) }
        }
    }

    /// Review reads a quote, so a drafted cash-out is shown as one: its fee in the bank currency's minor units.
    static func quote(from draft: DollarSendDraft, amount: TokenAmount, currency: Currency) -> Quote {
        let receive = Int((Double(draft.receive.amount) ?? 0).rounded())
        let dollars = Double(amount.decimalString) ?? 0
        let rate = dollars > 0 ? Double(receive) / dollars : 0
        let fee = TokenAmount(decimalString: draft.feeUsd) ?? .zero
        let feeMinor = Int(((Double(draft.feeUsd) ?? 0) * rate * 100).rounded())
        return Quote(
            quoteId: draft.sendId, token: .usdc, currency: currency, amount: amount, rateBeforeFees: rate,
            fees: Fees(provider: feeMinor, network: 0, total: feeMinor), rate: rate, receive: receive,
            provider: .paycrest, bestOf: 1, routes: [], expiresIn: draftLifetime, etaSeconds: nil, savingVsNext: nil,
            totalDebit: String(amount.baseUnits + fee.baseUnits), maxAmount: nil
        )
    }

    /// What the receipt shows for an approved cash-out, under the id Activity lists it by, so it never shows twice.
    static func payout(from draft: DollarSendDraft, quote: Quote, to account: VerifiedAccount) -> Payout {
        Payout(
            payoutId: draft.cashOutId ?? draft.sendId, state: .withProvider, accountName: draft.toName,
            account: Account(bank: account.bank, number: account.number), amount: quote.amount, receive: quote.receive,
            currency: quote.currency, rate: quote.rate, fees: quote.fees, provider: quote.provider,
            deposit: Deposit(chain: "solana", address: "", amount: quote.debit ?? quote.amount), providerOrder: nil,
            vaultReceipt: nil, bankReference: nil, seconds: nil, history: []
        )
    }
}
