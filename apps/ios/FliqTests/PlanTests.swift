import XCTest
@testable import Fliq

final class PlanTests: XCTestCase {
    private var fixtures: FixtureClient { FixtureClient() }

    func testTheFreeAndPlusFixturesReadAsTheScreenShowsThem() throws {
        let free: PlanOverview = try fixtures.load("plan.free")
        XCTAssertEqual(free.plan, .free)
        XCTAssertFalse(free.isPlus)
        XCTAssertEqual(free.price, "$9.99")
        XCTAssertEqual(free.sendsLine, "3 of 5 free sends left")
        XCTAssertEqual(free.settingsLabel, "3 free sends left")
        XCTAssertEqual(free.points.balance, 150)
        XCTAssertEqual(free.history.count, 2)

        let plus: PlanOverview = try fixtures.load("plan.plus")
        XCTAssertTrue(plus.isPlus)
        XCTAssertEqual(plus.sendsLine, "47 of 50 covered sends left")
        XCTAssertTrue(plus.settingsLabel.hasPrefix("On until "))
        XCTAssertEqual(plus.points.multiplier, 2)
    }

    func testAPurchaseIsADraftWithThePlanAttached() throws {
        let purchase: PlusPurchase = try fixtures.load("plus.purchase")
        XCTAssertEqual(purchase.planId, "pln_01m9kd2x4c8t7q6n5r3w2y1z0c")
        XCTAssertEqual(purchase.draft.toName, "fliq Plus")
        XCTAssertEqual(purchase.draft.usd, "9.99")
        XCTAssertEqual(purchase.draft.feeUsd, "0.00")
    }

    func testPointsReadInWords() {
        XCTAssertEqual(PlanOverview.points(1), "1 point")
        XCTAssertEqual(PlanOverview.points(150), "150 points")
        XCTAssertEqual(PlanOverview.points(1200), "1,200 points")
    }

    func testTheInviteOverviewCarriesPoints() throws {
        let overview: ReferralOverview = try fixtures.load("referrals.overview")
        XCTAssertEqual(overview.inviterPoints, 100)
        XCTAssertEqual(overview.friendPoints, 50)
        XCTAssertEqual(overview.totalPoints, 150)
        XCTAssertEqual(overview.friends.first?.points, 100)
        let joined: ReferralJoined = try fixtures.load("referral.joined")
        XCTAssertEqual(joined.friendPoints, 50)
    }
}
