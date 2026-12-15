import XCTest
@testable import Fliq

/// Paying another fliq user from the vault, and starting a payout from the Pay to sheet.
@MainActor
final class PersonPayTests: XCTestCase {
    private struct Refusing: VaultTransfers {
        let reason: String
        func send(_ amount: TokenAmount, to recipient: String) async throws -> RelayResult? { throw TransferError.refused(reason) }
        func release(_ payout: Payout) async throws -> RelayResult? { throw TransferError.refused(reason) }
    }

    private func flow(transfers: any VaultTransfers = FixtureVaultTransfers(), balance: Int64 = 100_000_000) -> PersonPayFlow {
        PersonPayFlow(api: FixtureClient(), transfers: transfers, vault: VaultStore(balance: TokenAmount(baseUnits: balance)), account: "tobi" + FliqName.suffix)
    }

    private actor CodeLog {
        private(set) var codes: [String?] = []
        func add(_ code: String?) { codes.append(code) }
    }

    private struct RecordingCode: VaultTransfers {
        let log: CodeLog
        func send(_ amount: TokenAmount, to recipient: String) async throws -> RelayResult? { nil }
        func release(_ payout: Payout) async throws -> RelayResult? { nil }
        func send(_ amount: TokenAmount, to recipient: String, paying requestCode: String?, onSigned: @Sendable () async -> Void) async throws -> RelayResult? {
            await log.add(requestCode)
            await onSigned()
            return nil
        }
    }

    func testPayingFromARequestLinkTellsTheAPIWhichRequest() async {
        let log = CodeLog()
        let flow = flow(transfers: RecordingCode(log: log))
        flow.requestCode = "k3x9Qa"
        await flow.lookUp()
        flow.enterAmount("5")
        _ = await flow.pay()
        let codes = await log.codes
        XCTAssertEqual(codes, ["k3x9Qa"])
    }

    func testAPaidUserLeavesTheVaultAtOnce() async {
        let flow = flow()
        await flow.lookUp()
        XCTAssertEqual(flow.person?.displayName, "Tobi A.")
        flow.enterAmount("25")

        let paid = await flow.pay()

        XCTAssertTrue(paid)
        XCTAssertEqual(flow.paid, TokenAmount(baseUnits: 25_000_000))
        XCTAssertEqual(flow.available, TokenAmount(baseUnits: 75_000_000))
    }

    func testThePaidScreenShowsAfterFaceIDAndConfirmsWhenTheVaultAnswers() async {
        let flow = flow()
        await flow.lookUp()
        flow.enterAmount("25")
        XCTAssertFalse(flow.isConfirmed)

        _ = await flow.pay()

        XCTAssertEqual(flow.paid, TokenAmount(baseUnits: 25_000_000))
        XCTAssertTrue(flow.isConfirmed)
    }

    func testARefusalAfterFaceIDTakesThePaidScreenBack() async {
        let flow = flow(transfers: Refusing(reason: "Smart contract panicked: nope"))
        await flow.lookUp()
        flow.enterAmount("25")

        let paid = await flow.pay()

        XCTAssertFalse(paid)
        XCTAssertNil(flow.paid, "Refusing signs first, so the paid screen had opened")
        XCTAssertFalse(flow.isConfirmed)
        XCTAssertEqual(flow.available, TokenAmount(baseUnits: 100_000_000))
    }

    func testMoreThanTheVaultHoldsCannotBePaid() async {
        let flow = flow(balance: 10_000_000)
        await flow.lookUp()
        flow.enterAmount("25")

        XCTAssertFalse(flow.canPay)
    }

    func testAVaultRefusalSaysWhyAndMovesNothing() async {
        let flow = flow(transfers: Refusing(reason: "Smart contract panicked: INSUFFICIENT_BALANCE"))
        await flow.lookUp()
        flow.enterAmount("5")

        let paid = await flow.pay()

        XCTAssertFalse(paid)
        XCTAssertEqual(flow.errorMessage, "Your balance doesn't have enough for this.")
        XCTAssertEqual(flow.available, TokenAmount(baseUnits: 100_000_000))
    }

    func testTheNameStartsWithoutItsSuffix() {
        XCTAssertEqual(flow().nameText, "tobi")
    }

    func testASavedAccountSkipsStraightToTheAmount() {
        let dara = VerifiedAccount(bank: "058", number: "0123456789", accountName: "DARA OKONKWO", institution: "GTBank", country: .ng)
        let pay = PayFlow(api: FixtureClient())

        pay.recipient.use(dara)

        XCTAssertEqual(pay.verified, dara)
        XCTAssertEqual(pay.currency, .ngn)
    }

    func testAKenyanAccountIsPaidInShillings() {
        let wanjiru = VerifiedAccount(bank: "mpesa", number: "0712345412", accountName: "WANJIRU K.", institution: "M-Pesa", country: .ke)
        let pay = PayFlow(api: FixtureClient())

        pay.recipient.use(wanjiru)

        XCTAssertEqual(pay.currency, .kes)
    }
}
