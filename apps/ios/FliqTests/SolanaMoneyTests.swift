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
        model.address = "0x1234567890abcdef1234567890abcdef12345678"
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
        XCTAssertEqual(drafted, [.wallet(address: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU")])
        XCTAssertEqual(model.stage, .done)
        XCTAssertEqual(model.explorer?.absoluteString, "https://solscan.io/tx/sig-1")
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

private actor RecordingDollarAPI: DollarAPI {
    private(set) var drafted: [DollarRecipient] = []
    private(set) var approved: [String] = []
    private let outcome: DollarSendResult.State
    private let needsIdentity: Bool

    init(outcome: DollarSendResult.State = .sending, needsIdentity: Bool = false) {
        self.outcome = outcome
        self.needsIdentity = needsIdentity
    }

    func balance() async throws -> DollarBalance { DollarBalance(usd: "10.00", onTheWayUsd: "0.00", home: nil) }

    func wallet() async throws -> MoneyWallet { MoneyWallet(address: "demo", balance: "10.00", canReceive: true) }

    func draftSend(to recipient: DollarRecipient, usd: TokenAmount) async throws -> DollarSendDraft {
        drafted.append(recipient)
        return DollarSendDraft(
            sendId: "sos_1", toName: "Tobi A.", usd: usd.decimalString, feeUsd: "0.00",
            receive: .init(amount: usd.decimalString, currency: "USD"),
            approval: DollarApproval(body: "{\"send\":1}", rpId: "fliq.cash", credentialIds: [])
        )
    }

    func approveSend(id: String, stamp: String) async throws -> DollarSendResult {
        approved.append(stamp)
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
