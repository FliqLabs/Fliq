import XCTest
@testable import Fliq

final class FestiveTests: XCTestCase {
    private var lagos: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Africa/Lagos")!
        calendar.locale = Locale(identifier: "en_GB")
        return calendar
    }

    private func day(_ year: Int, _ month: Int, _ day: Int, hour: Int = 12) -> Date {
        lagos.date(from: DateComponents(year: year, month: month, day: day, hour: hour))!
    }

    func testTheChristmasLookRunsThroughDecemberToTheThirdOfJanuary() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .current
        func local(_ year: Int, _ month: Int, _ day: Int) -> Date {
            calendar.date(from: DateComponents(year: year, month: month, day: day, hour: 12))!
        }
        XCTAssertFalse(Festive.isSeason(local(2026, 11, 30)))
        XCTAssertTrue(Festive.isSeason(local(2026, 12, 1)))
        XCTAssertTrue(Festive.isSeason(local(2026, 12, 25)))
        XCTAssertTrue(Festive.isSeason(local(2027, 1, 3)))
        XCTAssertFalse(Festive.isSeason(local(2027, 1, 4)))
        XCTAssertFalse(Festive.isSeason(local(2027, 6, 12)))
    }

    func testTheOfferSaysWhenItEndsThenCountsDown() {
        // The Christmas offer ends at the end of 3 January in Lagos.
        let offer = ReferralOffer(name: "christmas", endsAt: lagos.date(from: DateComponents(year: 2027, month: 1, day: 3, hour: 23, minute: 59, second: 59))!)
        XCTAssertEqual(offer.title, "Christmas offer")
        XCTAssertEqual(offer.endsLine(now: day(2026, 12, 24), calendar: lagos), "Ends 3 Jan")
        XCTAssertEqual(offer.endsLine(now: day(2026, 12, 27), calendar: lagos), "Ends in 7 days")
        XCTAssertEqual(offer.endsLine(now: day(2027, 1, 1), calendar: lagos), "Ends in 2 days")
        XCTAssertEqual(offer.endsLine(now: day(2027, 1, 2), calendar: lagos), "Ends tomorrow")
        XCTAssertEqual(offer.endsLine(now: day(2027, 1, 3, hour: 9), calendar: lagos), "Ends today")
        XCTAssertEqual(offer.endsLine(now: day(2027, 1, 4, hour: 0), calendar: lagos), "Ended")
    }

    func testAnyOtherOfferIsAPlainLimitedOffer() {
        let offer = ReferralOffer(name: "easter", endsAt: day(2027, 4, 1))
        XCTAssertFalse(offer.isChristmas)
        XCTAssertEqual(offer.title, "Limited offer")
    }

    func testTheOverviewCarriesTheOfferAndStillReadsWithoutOne() throws {
        let with = try FliqJSON.decoder().decode(ReferralOverview.self, from: Data(Self.overview(offer: #""offer": {"name": "christmas", "ends_at": "2027-01-03T22:59:59.000Z"},"#).utf8))
        XCTAssertEqual(with.offer?.name, "christmas")
        XCTAssertEqual(with.offer?.endsAt, ISO8601DateFormatter().date(from: "2027-01-03T22:59:59Z"))
        // The API before the offer, and an offer that was never set.
        XCTAssertNil(try FliqJSON.decoder().decode(ReferralOverview.self, from: Data(Self.overview(offer: "").utf8)).offer)
        XCTAssertNil(try FliqJSON.decoder().decode(ReferralOverview.self, from: Data(Self.overview(offer: #""offer": null,"#).utf8)).offer)
    }

    private static func overview(offer: String) -> String {
        """
        {"enabled": true, \(offer) "code": "tobi", "link": "https://fliq.cash/i/tobi", "inviter_usd": "0.00", "friend_usd": "0.00",
         "qualify_usd": "5.00", "window_days": 14, "invited": 0, "qualified": 0, "earned_usd": "0.00", "this_month_usd": "0.00",
         "friends": [], "inviter": null, "can_set_inviter": false, "inviter_points": 100, "friend_points": 50, "points": 0,
         "this_month_points": 0, "total_points": 0}
        """
    }
}
