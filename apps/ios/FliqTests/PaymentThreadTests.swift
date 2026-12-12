import XCTest
@testable import Fliq

final class PaymentThreadTests: XCTestCase {
    private func item(_ kind: String, _ status: String, usd: String, at: String, account: String?) throws -> ActivityItem {
        let near = account.map { "\"\($0)\"" } ?? "null"
        let json = """
        {
          "activity_id": "act_\(at)", "kind": "\(kind)", "status": "\(status)", "at": "\(at)",
          "party": { "name": "Someone", "near_account": \(near), "institution": null, "account_last4": null, "photo_url": null },
          "provider": null, "agent": null, "local": null, "usd": "\(usd)", "token": null, "seconds": null,
          "reason": null, "ref_id": "ref_made_up"
        }
        """
        return try FliqJSON.decoder().decode(ActivityItem.self, from: Data(json.utf8))
    }

    func testKeepsOnlyPaymentsWithThatPersonOldestFirst() throws {
        let dara = "dara" + FliqName.suffix
        let history = try [
            item("transfer_out", "sent", usd: "5.00", at: "2026-12-10T10:00:00.000Z", account: dara),
            item("transfer_in", "received", usd: "2.50", at: "2026-12-09T10:00:00.000Z", account: dara),
            item("transfer_out", "sent", usd: "9.00", at: "2026-12-11T10:00:00.000Z", account: "tobi" + FliqName.suffix),
            item("payout", "paid", usd: "3.00", at: "2026-12-11T11:00:00.000Z", account: nil),
        ]

        let thread = PaymentThread(history: history, with: dara)

        XCTAssertEqual(thread.messages.map(\.amount.decimalString), ["2.5", "5"].map { TokenAmount(decimalString: $0)!.decimalString })
        XCTAssertEqual(thread.messages.map(\.outgoing), [false, true])
    }

    func testSuggestsRecentAmountsSentWithoutRepeats() throws {
        let dara = "dara" + FliqName.suffix
        let history = try [
            item("transfer_out", "sent", usd: "5.00", at: "2026-12-01T10:00:00.000Z", account: dara),
            item("transfer_out", "sent", usd: "10.00", at: "2026-12-02T10:00:00.000Z", account: dara),
            item("transfer_out", "sent", usd: "5.00", at: "2026-12-03T10:00:00.000Z", account: dara),
            item("transfer_in", "received", usd: "7.00", at: "2026-12-04T10:00:00.000Z", account: dara),
        ]

        let usual = PaymentThread(history: history, with: dara).usualAmounts

        XCTAssertEqual(usual, [TokenAmount(decimalString: "5")!, TokenAmount(decimalString: "10")!])
    }
}
