import XCTest
@testable import Fliq

@MainActor
final class MoneyInFlightTests: XCTestCase {
    private func line(_ status: String, id: String = "sco_1", kind: ActivityItem.Kind = .payout, at date: Date = .now) -> ActivityLine {
        let item = ActivityItem(
            activityId: "act_\(id)", kind: kind, status: status, at: date,
            party: .init(name: "DARA OKONKWO", nearAccount: nil, institution: nil, accountLast4: nil, photoUrl: nil),
            provider: "paycrest", agent: nil, local: .init(amount: "68816.00", currency: "NGN"), usd: "50.00", token: nil,
            seconds: nil, reason: nil, refId: id, txHash: nil
        )
        return ActivityLine(.history(item), institutions: [:])
    }

    private func trip() -> MoneyInFlight.Trip { MoneyInFlight.Trip(line("pending", id: "sco_new")) }

    private func until(_ seconds: Double = 5, _ done: () -> Bool) async {
        let end = Date.now.addingTimeInterval(seconds)
        while !done(), Date.now < end { try? await Task.sleep(for: .milliseconds(20)) }
    }

    func testASendStillMovingComesBackAtTheTopWithItsLocalAmount() async {
        let flight = MoneyInFlight()
        flight.sync([line("pending")])
        XCTAssertTrue(flight.isOnHome)
        XCTAssertFalse(flight.isCovering, "Nobody sees the animation for something they sent earlier")
        XCTAssertEqual(flight.trip?.amount, "₦68,816")
        XCTAssertTrue(flight.shows(line("pending")), "Home leaves it out of the list while the pill has it")

        flight.sync([line("paid")])
        await until { flight.outcome == .sent }
        XCTAssertEqual(flight.outcome, .sent)
    }

    func testWhatIsDoneOldOrComingInNeverShowsAsSending() {
        let flight = MoneyInFlight()
        flight.sync([line("paid"), line("pending", kind: .deposit), line("pending", at: .now.addingTimeInterval(-2 * 24 * 3600))])
        XCTAssertNil(flight.trip)
    }

    func testAStaleHistoryDoesNotBringAFinishedSendBack() async {
        let flight = MoneyInFlight()
        flight.sync([line("pending")])
        flight.sync([line("paid")])
        await until { flight.outcome == .sent }
        flight.dismiss()
        flight.sync([line("pending")])
        XCTAssertNil(flight.trip)
    }

    func testARefusedSendNeverReachesHome() async {
        let flight = MoneyInFlight()
        let trip = trip()
        flight.begin(trip, animated: true)
        XCTAssertTrue(flight.isCovering)
        XCTAssertFalse(flight.isOnHome, "Nothing says Sending until the send has been taken")
        flight.cancel(trip.id)
        XCTAssertFalse(flight.isCovering)
        await flight.accept(trip.id)
        XCTAssertNil(flight.trip)
    }

    func testTheAnimationWaitsForTheSendAndThenGoesHome() async {
        let flight = MoneyInFlight()
        let trip = trip()
        flight.begin(trip, animated: true)
        flight.skip()
        try? await Task.sleep(for: .milliseconds(600))
        XCTAssertEqual(flight.stage, .flying, "A tap can't skip past a send that hasn't been taken")
        await flight.accept(trip.id)
        XCTAssertTrue(flight.isOnHome)
        await until { flight.stage == .home }
        XCTAssertEqual(flight.stage, .home)
    }

    func testABankThatPaysAtOnceStillShowsSendingFirst() async {
        let flight = MoneyInFlight()
        let trip = trip()
        flight.begin(trip, animated: false)
        await flight.accept(trip.id)
        let started = Date.now
        await flight.finish(trip.id, .sent)
        XCTAssertGreaterThanOrEqual(Date.now.timeIntervalSince(started), MoneyInFlight.showsSendingFor)
        XCTAssertEqual(flight.outcome, .sent)
    }

    func testEveryCoinCrossesAndAllButOneDropIntoTheBank() {
        let dance = CoinDance(size: CGSize(width: 402, height: 874))
        let blue = CoinFace.token("USDC"), naira = CoinFace.cash("₦")
        let before = dance.coins(at: CoinDance.hopStart(0) - 0.01, from: blue, to: naira)
        XCTAssertEqual(before.count, CoinDance.count)
        XCTAssertTrue(before.allSatisfy { $0.front == blue })
        let across = dance.coins(at: CoinDance.gathers, from: blue, to: naira)
        XCTAssertEqual(across.count, CoinDance.count)
        XCTAssertTrue(across.allSatisfy { $0.front == naira })
        XCTAssertEqual(dance.coins(at: CoinDance.ready + 0.3, from: blue, to: naira).count, 1)
        XCTAssertLessThan(CoinDance.ready + CoinDance.leaving, 6.2, "The whole thing stays short")
    }

    func testACashOutKeepsTheIdActivityListsItBy() {
        let draft = DollarSendDraft(
            sendId: "sos_1", toName: "Ada Obi", usd: "50.00", feeUsd: "0.00", receive: .init(amount: "68816", currency: "NGN"),
            cashOutId: "sco_1", approval: DollarApproval(body: "{}", rpId: "fliq.cash", credentialIds: [])
        )
        let quote = PayFlow.quote(from: draft, amount: TokenAmount(baseUnits: 50_000_000), currency: .ngn)
        let account = VerifiedAccount(bank: "058", number: "0123456789", accountName: "ADA OBI", institution: "GTBank")
        XCTAssertEqual(PayFlow.payout(from: draft, quote: quote, to: account).payoutId, "sco_1")
    }
}
