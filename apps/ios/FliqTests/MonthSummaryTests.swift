import XCTest
@testable import Fliq

final class MonthSummaryTests: XCTestCase {
    private let now = ISO8601DateFormatter().date(from: "2026-11-20T12:00:00Z")!
    private var calendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        return calendar
    }

    private func item(_ kind: String, _ status: String, usd: String, at: String = "2026-11-14T10:00:00.000Z", naira: String? = nil) throws -> ActivityItem {
        let local = naira.map { "{ \"amount\": \"\($0)\", \"currency\": \"NGN\" }" } ?? "null"
        let json = """
        {
          "activity_id": "act_made_up", "kind": "\(kind)", "status": "\(status)", "at": "\(at)",
          "party": { "name": "Someone", "near_account": null, "institution": null, "account_last4": null, "photo_url": null },
          "provider": null, "agent": null, "local": \(local), "usd": "\(usd)", "token": null, "seconds": null,
          "reason": null, "ref_id": "ref_made_up"
        }
        """
        return try FliqJSON.decoder().decode(ActivityItem.self, from: Data(json.utf8))
    }

    func testCountsOnlyWhatFinishedThisMonth() throws {
        let history = try [
            item("deposit", "received", usd: "15.04"),
            item("transfer_in", "received", usd: "2.00"),
            item("transfer_out", "sent", usd: "3.50"),
            item("payout", "paid", usd: "1.78", naira: "2551"),
            item("payout", "failed", usd: "9.00", naira: "13000"),
            item("deposit", "received", usd: "100.00", at: "2026-10-30T10:00:00.000Z"),
        ]

        let summary = MonthSummary(history: history, now: now, calendar: calendar)

        XCTAssertEqual(summary.moneyIn, Decimal(string: "17.04"))
        XCTAssertEqual(summary.moneyOut, Decimal(string: "5.28"))
        XCTAssertEqual(summary.cashedOutNaira, 2551)
        XCTAssertEqual(summary.cashOuts, 1, "A failed cash-out and last month's deposit are left out")
        XCTAssertEqual(summary.days.count, 20, "One bar per day so far")
        XCTAssertEqual(summary.days[13].moneyIn, Decimal(string: "17.04"))
        XCTAssertEqual(summary.days[13].moneyOut, Decimal(string: "5.28"))
    }
}
