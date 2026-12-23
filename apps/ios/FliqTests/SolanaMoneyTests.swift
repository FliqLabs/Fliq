import XCTest
@testable import Fliq

/// Accounts with a dollar wallet use it for balance, sends, cash-outs and naira top-ups; others keep the vault.
@MainActor
final class SolanaMoneyTests: XCTestCase {
    override func tearDown() {
        MoneyRail.forget()
        super.tearDown()
    }

    func testAnAccountWithADollarWalletMovesToIt() async {
        let environment = AppEnvironment(api: FixtureClient(), dollarAPI: FixtureDollarAPI(hasWallet: true), rail: .vault, dollarStamp: { _ in "stamp" })
        await environment.checkRail()
        XCTAssertEqual(environment.rail, .dollar)
        XCTAssertTrue(environment.transfers is DollarTransfers)
        XCTAssertEqual(MoneyRail.stored(), .dollar, "Kept for the next launch")
    }

    func testAnAccountWithoutOneKeepsTheVault() async {
        let environment = AppEnvironment(api: FixtureClient(), dollarAPI: FixtureDollarAPI(hasWallet: false), rail: .vault)
        await environment.checkRail()
        XCTAssertEqual(environment.rail, .vault)
        XCTAssertFalse(environment.transfers is DollarTransfers)
    }

    func testADollarSendIsDraftedThenApprovedWithTheStamp() async throws {
        let api = RecordingDollarAPI()
        let transfers = DollarTransfers(api: api, stamp: { approval in "stamp-for-\(approval.body)" })
        XCTAssertFalse(transfers.signsWithDeviceKey)
        _ = try await transfers.send(TokenAmount(baseUnits: 5_000_000), to: "tobi.fliqaccount.near")
        let drafted = await api.drafted
        let approved = await api.approved
        XCTAssertEqual(drafted, [.person("tobi.fliqaccount.near")])
        XCTAssertEqual(approved, ["stamp-for-{\"send\":1}"])
    }

    func testAFailedDollarSendThrows() async {
        let api = RecordingDollarAPI(outcome: .failed)
        let transfers = DollarTransfers(api: api, stamp: { _ in "stamp" })
        do {
            _ = try await transfers.send(TokenAmount(baseUnits: 1_000_000), to: "tobi")
            XCTFail("A failed send must not look sent")
        } catch {}
    }

    func testACashOutDraftReadsAsAQuoteWithItsFee() {
        let draft = DollarSendDraft(
            sendId: "sos_1", toName: "Ada Obi", usd: "10.00", feeUsd: "0.25",
            receive: .init(amount: "15000.00", currency: "NGN"),
            approval: DollarApproval(body: "{}", rpId: "fliq.cash", credentialIds: [])
        )
        let quote = PayFlow.quote(from: draft, amount: TokenAmount(baseUnits: 10_000_000), currency: .ngn)
        XCTAssertEqual(quote.receive, 15_000)
        XCTAssertEqual(quote.rate, 1_500)
        XCTAssertEqual(quote.debit, TokenAmount(baseUnits: 10_250_000))
        XCTAssertEqual(quote.fees.total, 37_500, "₦375 in kobo")
    }

    func testTheFirstTopUpAsksWhoYouAreThenShowsTheAccount() async {
        let api = RecordingDollarAPI(needsIdentity: true)
        let model = NairaTopUpModel(api: api)
        _ = model.type("10000")
        await model.start()
        XCTAssertEqual(model.stage, .identity)

        model.identity = TopUpIdentity(firstName: "Ada", lastName: "Obi", birthDate: Date(timeIntervalSince1970: 0), document: .nin, number: "00000000000")
        await model.confirmIdentity()
        XCTAssertEqual(model.stage, .paying)
        XCTAssertEqual(model.topUp?.accountNumber, "0000000000")
    }

    func testAWalletSendTakesOnlySolanaAddressesThenDraftsApprovesAndFollowsIt() async {
        let api = RecordingDollarAPI()
        let model = WalletSendModel(api: api, transfers: DollarTransfers(api: api, stamp: { _ in "stamp" }))
        model.address = "not-an-address"
        XCTAssertNotNil(model.addressProblem)
        XCTAssertFalse(model.canContinue)
        model.paste("  7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU \n")
        XCTAssertNil(model.addressProblem)
        model.toAmount()
        XCTAssertEqual(model.stage, .amount)

        await model.loadBalance()
        _ = model.type("12")
        XCTAssertTrue(model.isOverBalance, "The fake balance is $10")
        model.sendAll()
        XCTAssertEqual(model.amount, TokenAmount(baseUnits: 10_000_000))
        await model.send()
        let drafted = await api.drafted
        XCTAssertEqual(drafted, [.wallet(address: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU", chain: "solana")])
        XCTAssertEqual(model.stage, .done)
        XCTAssertEqual(model.explorer?.absoluteString, "https://solscan.io/tx/sig-1")
    }

    @MainActor
    func testAWalletSentToComesBackAsRecentAndIsOfferedASave() async {
        let api = RecordingDollarAPI()
        let book = WalletBook(keychain: nil)
        let model = WalletSendModel(api: api, transfers: DollarTransfers(api: api, stamp: { _ in "stamp" }), wallets: book)
        XCTAssertTrue(model.recentWallets.isEmpty)
        model.paste("7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU")
        model.toAmount()
        _ = model.type("2")
        await model.send()
        XCTAssertEqual(model.stage, .done)
        XCTAssertTrue(model.offersToSave, "A new address is offered a name after the send")

        let next = WalletSendModel(api: api, transfers: DollarTransfers(api: api, stamp: { _ in "stamp" }), wallets: book)
        XCTAssertEqual(next.recentWallets.map(\.address), ["7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU"])
        next.pick(address: next.recentWallets[0].address, chain: .solana)
        XCTAssertEqual(next.stage, .amount, "A recent wallet goes straight to the amount")
    }

    func testAWalletAddressPicksItsNetworkAndAnOxAddressAsksWhich() {
        let api = RecordingDollarAPI()
        let model = WalletSendModel(api: api, transfers: DollarTransfers(api: api, stamp: { _ in "stamp" }))
        model.paste("0x1234567890abcdef1234567890abcdef12345678")
        XCTAssertNil(model.addressProblem, "An 0x address is valid on Base and the other EVM networks")
        XCTAssertTrue(model.needsNetworkChoice)
        XCTAssertEqual(model.chain, .base, "Base first, the cheapest and most used")
        model.chain = .ethereum
        _ = model.type("5")
        XCTAssertTrue(model.isBelowMinimum, "Ethereum's fee makes $10 the smallest send")
        XCTAssertNotNil(model.minimumNote)
        model.paste("TLa2f6VPqDgRE67v1736s7bJ8Ray5wYjU7")
        XCTAssertEqual(model.chain, .tron)
        XCTAssertFalse(model.needsNetworkChoice)
        model.paste("7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU")
        XCTAssertEqual(model.chain, .solana)
        XCTAssertFalse(model.isCrossing)
    }

    func testASendToAnotherNetworkWaitsForTheCrossingBeforeDone() async {
        let api = RecordingDollarAPI(crossing: "snd_1")
        let sends = FixtureSendsAPI()
        _ = try? await sends.start(chain: "base", address: "0x1234567890abcdef1234567890abcdef12345678", amount: TokenAmount(baseUnits: 5_000_000), idempotencyKey: "k")
        let model = WalletSendModel(api: api, transfers: DollarTransfers(api: api, stamp: { _ in "stamp" }), sends: sends, address: "0x1234567890abcdef1234567890abcdef12345678")
        XCTAssertEqual(model.chain, .base)
        model.toAmount()
        await model.loadBalance()
        _ = model.type("5")
        await model.send()
        let drafted = await api.drafted
        XCTAssertEqual(drafted, [.wallet(address: "0x1234567890abcdef1234567890abcdef12345678", chain: "base")])
        XCTAssertTrue(model.leftSolana)
        XCTAssertEqual(model.stage, .done, "Done only once the crossing is delivered")
        XCTAssertEqual(model.explorer?.absoluteString, "https://basescan.org/tx/demo")
    }

    func testOnlySignOnlySendsCanUseThisIPhonesKey() async throws {
        XCTAssertTrue(DollarTransfers.isSignOnly(#"{"type":"ACTIVITY_TYPE_SIGN_TRANSACTION_V2","organizationId":"o"}"#))
        XCTAssertFalse(DollarTransfers.isSignOnly(#"{"type":"ACTIVITY_TYPE_SOL_SEND_TRANSACTION_V2"}"#))
        // The simulator has no Secure Enclave, so the passkey still signs and nothing else is asked.
        let api = RecordingDollarAPI()
        let transfers = DollarTransfers(api: api, stamp: { _ in "passkey" })
        _ = try await transfers.send(TokenAmount(baseUnits: 1_000_000), to: "tobi")
        let approved = await api.approved
        XCTAssertEqual(approved, ["passkey"])
    }

    func testCashOutStatesReadAsPayoutStates() {
        XCTAssertEqual(MoneyCashOut(cashOutId: "coo_1", state: "paying_out", fiatReference: nil).payoutState, .payingOut)
        XCTAssertEqual(MoneyCashOut(cashOutId: "coo_1", state: "settled", fiatReference: "ref").payoutState, .settled)
        XCTAssertEqual(MoneyCashOut(cashOutId: "coo_1", state: "authorized", fiatReference: nil).payoutState, .created)
    }

    func testTopUpsStopAtFiveMillionNaira() {
        let model = NairaTopUpModel(api: RecordingDollarAPI())
        _ = model.type("5000001")
        XCTAssertNil(model.naira)
        XCTAssertTrue(model.isOverLimit)
        XCTAssertFalse(TopUpIdentity(firstName: "Ada", lastName: "", birthDate: .now, document: .bvn, number: "00000000000").isComplete)
    }
}

@MainActor
final class SlowConfirmTests: XCTestCase {
    private func draft(_ api: RecordingDollarAPI, age: TimeInterval) async throws -> DollarSendDraft {
        var draft = try await api.draftSend(to: .bank(recipientId: "rcp_1"), usd: TokenAmount(baseUnits: 6_500_000))
        draft.receivedAt = .now.addingTimeInterval(-age)
        return draft
    }

    private func transfers(_ api: RecordingDollarAPI) -> DollarTransfers {
        DollarTransfers(api: api, stamp: { "stamp-for-\($0.body)" })
    }

    func testAfterAWhileOnConfirmTheSendIsRenewedBeforeItIsSigned() async throws {
        let api = RecordingDollarAPI()
        try await transfers(api).approve(draft(api, age: 50))
        let approved = await api.approved
        XCTAssertEqual(approved, ["stamp-for-{\"send\":2}"])
    }

    func testAQuickSendSkipsTheExtraStep() async throws {
        let api = RecordingDollarAPI()
        try await transfers(api).approve(draft(api, age: 1))
        let renewed = await api.renewed
        XCTAssertEqual(renewed, 0)
    }

    func testASendThatRanOutOnTheWayIsRenewedAndSignedOnceMore() async throws {
        let api = RecordingDollarAPI(tooOld: 1)
        try await transfers(api).approve(draft(api, age: 1))
        let approved = await api.approved
        XCTAssertEqual(approved, ["stamp-for-{\"send\":1}", "stamp-for-{\"send\":2}"])
    }

    func testItStopsAfterTheSecondTry() async throws {
        let api = RecordingDollarAPI(tooOld: 5)
        do {
            try await transfers(api).approve(draft(api, age: 1))
            XCTFail("It never went")
        } catch APIError.server(_, let detail) {
            XCTAssertEqual(detail.code, "send_expired")
        }
        let approved = await api.approved
        XCTAssertEqual(approved.count, 2)
    }

    private func cashOut(_ api: RecordingDollarAPI) -> PayFlow {
        let flow = PayFlow(api: FixtureClient(), vault: VaultStore(balance: TokenAmount(baseUnits: 6_564_000)), transfers: transfers(api))
        var account = VerifiedAccount(bank: "999992", number: "0123456789", accountName: "DARA OKONKWO", institution: "OPay")
        account.recipientId = "rcp_1"
        flow.recipient.use(account)
        return flow
    }

    func testMaxOnTheDollarBalanceStaysAsFilledAndGoesThrough() async {
        let api = RecordingDollarAPI()
        let flow = cashOut(api)
        await flow.useMax()
        XCTAssertEqual(flow.amountText, "6.52")
        let ready = await flow.fetchQuote()
        XCTAssertTrue(ready)
        XCTAssertEqual(flow.amountText, "6.52")
    }

    func testMaxComesDownWhenTheFeeIsHigher() async {
        let api = RecordingDollarAPI(most: TokenAmount(baseUnits: 6_400_000))
        let flow = cashOut(api)
        await flow.useMax()
        let ready = await flow.fetchQuote()
        XCTAssertTrue(ready)
        XCTAssertEqual(flow.amountText, "6.31")
        XCTAssertEqual(flow.quote?.amount, TokenAmount(baseUnits: 6_310_000))
    }

    func testATypedAmountIsNeverChanged() async {
        let api = RecordingDollarAPI(most: TokenAmount(baseUnits: 6_400_000))
        let flow = cashOut(api)
        flow.enterAmount("6.52")
        let ready = await flow.fetchQuote()
        XCTAssertFalse(ready)
        XCTAssertEqual(flow.amountText, "6.52")
    }
}

private actor RecordingDollarAPI: DollarAPI {
    private(set) var drafted: [DollarRecipient] = []
    private(set) var approved: [String] = []
    private(set) var renewed = 0
    private(set) var amounts: [String] = []
    /// How many approvals Solana refuses as too old, and the most a draft can be.
    private var tooOld: Int
    private let most: TokenAmount?
    private let outcome: DollarSendResult.State
    private let needsIdentity: Bool

    private let crossing: String?

    init(outcome: DollarSendResult.State = .sending, needsIdentity: Bool = false, crossing: String? = nil, tooOld: Int = 0, most: TokenAmount? = nil) {
        self.tooOld = tooOld
        self.most = most
        self.crossing = crossing
        self.outcome = outcome
        self.needsIdentity = needsIdentity
    }

    func balance() async throws -> DollarBalance { DollarBalance(usd: "10.00", onTheWayUsd: "0.00", home: nil) }

    func wallet() async throws -> MoneyWallet { MoneyWallet(address: "demo", balance: "10.00", canReceive: true) }

    func plan() async throws -> PlanOverview { try FixtureClient().load("plan.free") }

    func buyPlus() async throws -> PlusPurchase { throw APIError.unexpected(status: 503) }

    func draftSend(to recipient: DollarRecipient, usd: TokenAmount) async throws -> DollarSendDraft {
        drafted.append(recipient)
        amounts.append(usd.decimalString)
        if let most, usd > most { throw APIError.server(status: 422, .init(code: "insufficient_balance", message: "You have $6.56.")) }
        var draft = DollarSendDraft(
            sendId: "sos_1", toName: "Tobi A.", usd: usd.decimalString, feeUsd: "0.00",
            receive: .init(amount: usd.decimalString, currency: "USD"),
            approval: DollarApproval(body: "{\"send\":1}", rpId: "fliq.cash", credentialIds: [])
        )
        draft.crossingId = crossing
        return draft
    }

    func renewSend(id: String) async throws -> DollarSendRenewal {
        renewed += 1
        return DollarSendRenewal(sendId: id, approval: DollarApproval(body: "{\"send\":\(renewed + 1)}", rpId: "fliq.cash", credentialIds: []))
    }

    func approveSend(id: String, stamp: String) async throws -> DollarSendResult {
        approved.append(stamp)
        if tooOld > 0 {
            tooOld -= 1
            throw APIError.server(status: 410, .init(code: "send_expired", message: "This quote ran out. Get a new one."))
        }
        return DollarSendResult(sendId: id, state: outcome)
    }

    func sendStatus(id: String) async throws -> DollarSendStatus {
        DollarSendStatus(sendId: id, state: "confirmed", signature: "sig-1")
    }

    func bankTopUp(naira: Int, identity: TopUpIdentity?) async throws -> BankTopUp {
        if needsIdentity, identity == nil {
            throw APIError.server(status: 422, ErrorBody.Detail(code: "kyc_required", message: "Add your details"))
        }
        return BankTopUp(
            topupId: "top_1", naira: String(naira), usd: "6.50", bankName: "Test Bank", accountNumber: "0000000000",
            accountName: "Test Account", payBy: .now.addingTimeInterval(1_800), state: .created
        )
    }

    func topUp(id: String) async throws -> BankTopUp {
        try await bankTopUp(naira: 0, identity: nil)
    }

    func cashOut(id: String) async throws -> MoneyCashOut {
        MoneyCashOut(cashOutId: id, state: "paying_out", fiatReference: nil)
    }

    func kycStatus() async throws -> KycStatus { needsIdentity ? .required : .done }

    func saveKyc(_ identity: TopUpIdentity) async throws {}

    func walletOptions() async throws -> PasskeyOptions { throw APIError.unexpected(status: 409) }

    func createWallet(challengeId: String, credential: Data) async throws -> MoneyWallet { try await wallet() }
}

@MainActor
final class DollarReceiveModelTests: XCTestCase {
    func testReceiveStartsOnSolanaAndAnotherNetworkReservesAnAddressForTheWallet() async {
        let api = RecordingDollarAPI()
        let model = DollarReceiveModel(api: api, deposits: FixtureDepositAPI())
        await model.start()
        XCTAssertEqual(model.load, .ready)
        XCTAssertTrue(model.isSolana)
        XCTAssertEqual(model.fee, "Zero")
        XCTAssertEqual(model.minimum, "None")
        XCTAssertEqual(model.networks.first?.chainId, "solana")
        XCTAssertFalse(model.networks.contains { $0.chainId == "near" || $0.group != .dollars }, "Only dollars, and never NEAR")
        XCTAssertTrue(model.networks.allSatisfy(\.toWallet))

        guard let base = model.networks.first(where: { $0.chainId == "base" }) else { return XCTFail("Base is offered") }
        await model.pick(base)
        XCTAssertFalse(model.isSolana)
        XCTAssertNotNil(model.address)
        XCTAssertNotEqual(model.fee, "Zero")
        XCTAssertTrue(model.note.contains("once"), "A NEAR Intents address takes one transfer")
    }
}
