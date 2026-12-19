import XCTest
@testable import Fliq

@MainActor
final class ReceivingTests: XCTestCase {
    private let start = Date.now

    private func line(_ status: String, id: String = "top_1", kind: ActivityItem.Kind = .deposit, usd: String = "25.00") -> ActivityLine {
        let item = ActivityItem(
            activityId: "act_\(id)", kind: kind, status: status, at: start,
            party: .init(name: kind == .deposit ? ActivityItem.bankPartyName : "Tobi A.", nearAccount: nil, institution: nil, accountLast4: nil, photoUrl: nil),
            provider: nil, agent: nil, local: nil, usd: usd, token: nil, seconds: nil, reason: nil, refId: id, txHash: nil
        )
        return ActivityLine(.history(item), institutions: [:])
    }

    /// A flight that has read $100 and knows `old` from before.
    private func flight(knowing old: [ActivityLine] = []) -> MoneyInFlight {
        let flight = MoneyInFlight()
        flight.remember(old)
        flight.read(balance: dollars(100), now: start)
        return flight
    }

    private func dollars(_ amount: Double) -> TokenAmount { TokenAmount(baseUnits: Int64(amount * 1_000_000)) }

    private func until(_ done: () -> Bool) async {
        let end = Date.now.addingTimeInterval(5)
        while !done(), Date.now < end { try? await Task.sleep(for: .milliseconds(20)) }
    }

    func testReceivedWaitsForTheBalanceNotTheList() async {
        let flight = flight()
        flight.sync([line("pending")])
        XCTAssertEqual(flight.trip?.isIncoming, true)
        XCTAssertEqual(flight.trip?.amount, "$25")
        XCTAssertEqual(flight.outcome, .moving)

        flight.sync([line("received")])
        try? await Task.sleep(for: .seconds(2))
        XCTAssertEqual(flight.outcome, .moving, "The list says received and the balance doesn't show it yet")
        XCTAssertTrue(flight.isExpecting)

        flight.read(balance: dollars(125))
        flight.sync([line("received")])
        await until { flight.outcome == .sent }
        XCTAssertEqual(flight.outcome, .sent)
        XCTAssertEqual(flight.arrival?.amount, dollars(25))
        flight.dismiss()
        flight.sync([line("received")])
        XCTAssertNil(flight.trip, "It is told once")
    }

    func testTheBalanceCanShowItBeforeTheList() async {
        let flight = flight()
        flight.sync([line("pending")])
        flight.read(balance: dollars(124.9))
        flight.sync([line("pending")])
        await until { flight.outcome == .sent }
        XCTAssertEqual(flight.trip?.amount, "$24.90", "What really landed")
        flight.dismiss()
        flight.sync([line("pending")])
        XCTAssertNil(flight.trip, "A late list doesn't bring it back")
    }

    func testMoneyFromAPersonGoesStraightToReceived() {
        let flight = flight()
        flight.read(balance: dollars(105))
        flight.sync([line("received", id: "sos_1_in", kind: .transferIn, usd: "5.00")])
        XCTAssertEqual(flight.outcome, .sent)
        XCTAssertEqual(flight.trip?.amount, "$5")
    }

    func testWhatWasAlreadyInTheHistoryIsNotNews() {
        let flight = flight(knowing: [line("received")])
        flight.read(balance: dollars(125))
        flight.sync([line("received")])
        XCTAssertNil(flight.trip)
    }

    func testDollarsWithNoRowAreReceivedToo() {
        let flight = flight()
        flight.read(balance: dollars(109.21))
        flight.receiveUnlisted([])
        XCTAssertEqual(flight.outcome, .sent)
        XCTAssertEqual(flight.trip?.amount, "$9.21")
        flight.dismiss()
        flight.receiveUnlisted([])
        XCTAssertNil(flight.trip)
    }

    func testOwnMoneyComingBackIsNeverCalledReceived() {
        let earn = flight()
        earn.expectOwnMoney()
        earn.read(balance: dollars(150))
        earn.receiveUnlisted([])
        XCTAssertNil(earn.trip, "Taken out of Earn")

        let refund = flight()
        refund.read(balance: dollars(150))
        refund.receiveUnlisted([line("pending", id: "coo_1", kind: .payout)])
        XCTAssertNil(refund.trip, "A send is still open, so it may be its refund")
        let refunded = [line("refunded", id: "coo_1", kind: .payout)]
        refund.sync(refunded)
        refund.receiveUnlisted(refunded)
        XCTAssertNil(refund.trip)
    }

    func testALateReadAfterASendIsNotMoneyReceived() {
        let flight = flight()
        flight.read(balance: dollars(50))
        flight.read(balance: dollars(100))
        flight.receiveUnlisted([])
        XCTAssertNil(flight.trip)
    }

    func testAStoryTheBalanceNeverConfirmsIsDropped() {
        let flight = flight()
        flight.sync([line("pending")], now: start)
        flight.sync([line("received")], now: start)
        flight.sync([line("received")], now: start.addingTimeInterval(61))
        XCTAssertNil(flight.trip)
        XCTAssertFalse(flight.isExpecting)
    }

    func testASendTakesThePillAndTheMoneyComingInGetsItBack() {
        let flight = flight()
        flight.sync([line("pending")])
        let send = MoneyInFlight.Trip(line("pending", id: "coo_2", kind: .payout))
        flight.begin(send, animated: false)
        XCTAssertEqual(flight.trip?.isIncoming, false)
        flight.cancel(send.id)
        flight.sync([line("pending")])
        XCTAssertEqual(flight.trip?.isIncoming, true)
    }
}
