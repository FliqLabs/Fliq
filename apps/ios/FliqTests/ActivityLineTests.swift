import XCTest
@testable import Fliq

final class ActivityLineTests: XCTestCase {
    private func line(kind: String = "deposit", status: String, reason: String? = nil, party: String = "Received from Solana") throws -> ActivityLine {
        let json = """
        {
          "activity_id": "act_made_up", "kind": "\(kind)", "status": "\(status)", "at": "2026-11-14T10:00:00.000Z",
          "party": { "name": "\(party)", "near_account": null, "institution": null, "account_last4": null, "photo_url": null },
          "provider": null, "agent": null, "local": null, "usd": "0.58", "token": "0.59 USDC", "seconds": null,
          "reason": \(reason.map { "\"\($0)\"" } ?? "null"), "ref_id": "dep_made_up"
        }
        """
        let item = try FliqJSON.decoder().decode(ActivityItem.self, from: Data(json.utf8))
        return ActivityLine(.history(item), institutions: [:])
    }

    /// A refunded deposit is in the user's NEAR Intents balance, and Home offers to bring it back, so it says so.
    func testARefundedDepositSaysTheMoneyIsSafeAndStopsSpinning() throws {
        let line = try line(status: "refunded")

        XCTAssertEqual(line.statusText, "Not received")
        XCTAssertNotEqual(line.outcome, .moving, "The ring only turns for a row that is moving")
        XCTAssertNotEqual(line.outcome, .refunded, "Refunded would say the money is back in the vault")
        XCTAssertEqual(line.amount, "0.59 USDC", "What was sent, not a credit")
        XCTAssertNil(line.dollars)
        XCTAssertEqual(line.steps.last?.title, "Sent back to you")
        XCTAssertEqual(line.steps.last?.detail, "Your money is safe. Add it back to your balance from Home.")
        XCTAssertTrue(line.facts.contains { $0 == ("Status", "Refunded to you") })
        XCTAssertFalse(line.facts.contains { $0.0 == "Delivered" })
    }

    /// A cash-out refused before the provider saw any money must not say it left the vault.
    func testACashOutThatNeverStartedSaysNothingLeftTheVault() throws {
        let line = try line(kind: "payout", status: "failed", reason: "not_started", party: "Faiz")

        XCTAssertEqual(line.steps.map(\.title), ["Didn't start"])
        XCTAssertEqual(line.steps.first?.detail, "Nothing left your balance")
        XCTAssertNil(line.dollars)
        XCTAssertTrue(line.facts.contains { $0 == ("From your balance", "Nothing moved") })
    }

    func testAFailedCashOutThatReachedTheProviderStillShowsItLeft() throws {
        let line = try line(kind: "payout", status: "failed", party: "Faiz")
        XCTAssertEqual(line.steps.first?.title, "Left your balance")
    }

    func testAFailedOrExpiredDepositReadsAsNotReceived() throws {
        XCTAssertEqual(try line(status: "failed").statusText, "Not received")
        let expired = try line(status: "expired")
        XCTAssertEqual(expired.statusText, "Not received")
        XCTAssertEqual(expired.steps.map(\.title), ["Not received"], "Nothing was seen, so nothing is called sent")
    }

    func testABankDepositThePartnerStoppedSaysTheMoneyIsSafe() throws {
        let line = try line(status: "failed", reason: "bank_stopped", party: ActivityItem.bankPartyName)
        XCTAssertEqual(line.steps.map(\.title), ["Paid from your bank", "Stopped before your balance"])
        XCTAssertTrue(line.steps.last?.detail.contains("If you sent money, it's safe") == true)
        XCTAssertTrue(line.facts.contains { $0 == ("Status", "Stopped") })
        XCTAssertNotEqual(line.outcome, .moving)
    }

    func testADepositStillOnItsWayIsArriving() throws {
        let line = try line(status: "pending")
        XCTAssertEqual(line.statusText, "Arriving")
        XCTAssertEqual(line.outcome, .moving)
        XCTAssertEqual(line.amount, "+$0.58")
    }

    func testADepositThatLandedIsReceived() throws {
        XCTAssertEqual(try line(status: "received").statusText, "Received")
    }

    /// Nothing is called delivered, and no delivery time is shown, until the dollars are in the balance.
    func testABankDepositOnItsWaySaysHowLongItUsuallyTakes() throws {
        let line = try line(status: "pending", party: ActivityItem.bankPartyName)

        XCTAssertEqual(line.statusText, "Arriving")
        XCTAssertEqual(line.steps.map(\.title), ["Paid from your bank", "Arriving in your balance"])
        XCTAssertEqual(line.steps.last?.detail, "Usually within 2 minutes")
        XCTAssertEqual(line.steps.last?.done, false)
        XCTAssertTrue(line.facts.contains { $0 == ("You get", "$0.58") })
        XCTAssertFalse(line.facts.contains { $0.0 == "Delivered" })
    }

    func testABankDepositThatLandedSaysDelivered() throws {
        let line = try line(status: "received", party: ActivityItem.bankPartyName)

        XCTAssertEqual(line.steps.last?.title, "Delivered to your balance")
        XCTAssertEqual(line.steps.last?.done, true)
        XCTAssertTrue(line.facts.contains { $0 == ("Delivered", "$0.58") })
    }

    /// The bank partner has the naira and is checking it. It can take days, so no time is promised.
    func testABankDepositBeingCheckedSaysSoAndSaysNotToPayAgain() throws {
        let line = try line(status: "pending", reason: "under_review", party: ActivityItem.bankPartyName)

        XCTAssertTrue(line.isBeingChecked)
        XCTAssertEqual(line.statusText, "Being checked")
        XCTAssertEqual(line.outcome, .moving)
        XCTAssertEqual(line.steps.map(\.title), ["Paid from your bank", "Being checked by our banking partner"])
        XCTAssertEqual(line.steps.last?.detail, MoneyTiming.checkedOutcome)
        XCTAssertTrue(line.steps.last?.detail.contains("Don't pay again") == true)
        XCTAssertFalse(line.steps.contains { $0.detail == MoneyTiming.usual }, "A check has no usual time")
        XCTAssertFalse(line.facts.contains { $0.0 == "Delivered" })
    }

    func testABankDepositSentBackForTheWrongPayerSaysWhy() throws {
        let line = try line(status: "refunded", reason: "payer_mismatch", party: ActivityItem.bankPartyName)

        XCTAssertTrue(line.isSentBackToBank)
        XCTAssertEqual(line.statusText, "Sent back to your bank")
        XCTAssertNotEqual(line.outcome, .moving)
        XCTAssertNil(line.dollars)
        XCTAssertEqual(line.steps.last?.title, "Sent back to your bank")
        XCTAssertEqual(line.steps.last?.detail, MoneyTiming.wrongPayer)
        XCTAssertFalse(line.facts.contains { $0.0 == "Delivered" })
    }

    func testABankDepositSentBackWithoutAReasonSaysWhereItWent() throws {
        let line = try line(status: "refunded", party: ActivityItem.bankPartyName)
        XCTAssertEqual(line.steps.last?.detail, MoneyTiming.sentBack)
    }

    func testACashOutOnItsWaySaysHowLongItUsuallyTakes() throws {
        let line = try line(kind: "payout", status: "pending", party: "Faiz")
        XCTAssertEqual(line.steps.last?.detail, "Usually within 2 minutes")
    }

    func testATopUpReadsTheHoldAndWhyItWasSentBack() throws {
        func topUp(_ extra: String) throws -> BankTopUp {
            let json = """
            { "topup_id": "stu_made_up", "naira": "3000.00", "usd": "2.01", "bank_name": "A Bank", "account_number": "0000000000",
              "account_name": "A NAME", "pay_by": "2026-12-26T21:00:00Z"\(extra) }
            """
            return try FliqJSON.decoder().decode(BankTopUp.self, from: Data(json.utf8))
        }

        let held = try topUp(#", "state": "paid_in", "hold": "review""#)
        XCTAssertTrue(held.isBeingChecked)
        XCTAssertFalse(try topUp(#", "state": "paid_in", "hold": null"#).isBeingChecked)
        XCTAssertFalse(try topUp("").isBeingChecked, "An older server sends neither field")

        let back = try topUp(#", "state": "refunded", "refund_reason": "payer_mismatch""#)
        XCTAssertTrue(back.wrongPayer)
        XCTAssertFalse(try topUp(#", "state": "refunded""#).wrongPayer)
    }

    func testARefundedCashOutStillSaysRefunded() throws {
        let line = try line(kind: "payout", status: "refunded")
        XCTAssertEqual(line.statusText, "Refunded")
        XCTAssertEqual(line.outcome, .refunded)
        XCTAssertTrue(line.subtitle.hasSuffix("Not paid, refunded to you"), "Says what happened to the money, not which provider failed")
        XCTAssertEqual(line.steps.last?.title, "Back in your balance")
    }

    func testABankDepositShowsTheNigerianFlagNotAnArrow() {
        let deposit = ActivityStore.BankDeposit(depositId: "dep_flag", naira: 10_000, usd: "6.96", startedAt: .now)
        let line = ActivityLine(.history(.bankDeposit(deposit, status: "pending")), institutions: [:])
        guard case .nigerianBank = line.badge else { return XCTFail("Expected the Nigerian flag, got \(line.badge)") }
    }
}
