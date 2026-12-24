import XCTest
@testable import Fliq

final class InviteTests: XCTestCase {
    func testTheLinkAndTheTypedCodeBothNameTheInviter() {
        let expected = InviteLink(code: "frank")
        XCTAssertEqual(InviteLink(URL(string: "https://fliq.cash/i/frank")!), expected)
        XCTAssertEqual(InviteLink(URL(string: "https://www.fliq.cash/i/Frank")!), expected, "Codes are lower case")
        XCTAssertEqual(InviteLink(URL(string: "fliq://invite/frank")!), expected)
        XCTAssertEqual(InviteLink(typed: " @Frank "), expected)
        XCTAssertEqual(InviteLink(typed: "https://fliq.cash/i/frank"), expected)
        XCTAssertEqual(InviteLink(typed: "fliq.cash/i/frank"), nil, "A bare host is not a code")
    }

    func testAnythingElseIsIgnored() {
        for text in ["https://fliq.cash/i", "https://fliq.cash/invite/frank", "https://evil.example/i/frank", "fliq://i/frank",
                     "https://fliq.cash/i/frank/extra", "https://fliq.cash/pay/frank/k3x9Qa", "https://fliq.cash/i/fr%20ank"] {
            XCTAssertNil(InviteLink(URL(string: text)!), text)
        }
        XCTAssertNil(InviteLink(typed: "not a code!"))
    }

    func testWholeDollarsReadAsWholeDollars() {
        XCTAssertEqual(ReferralOverview.whole("1.00"), "$1")
        XCTAssertEqual(ReferralOverview.whole("5.00"), "$5")
        XCTAssertEqual(ReferralOverview.whole("2.50"), "$2.50")
    }

    func testTheSimulatorCompoundsAtTheRateShown() {
        XCTAssertEqual(EarnSimulator.grow(10_000, apy: 0.0397, months: 12), 10_397, accuracy: 0.01)
        XCTAssertEqual(EarnSimulator.grow(1_000, apy: 0.08, months: 6), 1_000 * pow(1.08, 0.5), accuracy: 0.001)
        XCTAssertEqual(EarnSimulator.path(amount: 100, apy: 0.08, months: 12).count, 12)
        XCTAssertEqual(EarnSimulator.path(amount: 100, apy: 0.08, months: 1).count, 4)
        XCTAssertEqual(EarnSimulator.path(amount: 100, apy: 0.08, months: 24).last!, EarnSimulator.grow(100, apy: 0.08, months: 24), accuracy: 0.000001)
    }

    @MainActor
    func testACodeIsLookedUpThenSaved() async {
        let model = InviteCodeModel(api: FixtureReferralAPI())
        model.text = "tobi"
        await model.resolve(InviteLink(code: "tobi")!)
        XCTAssertEqual(model.inviter?.name, "tobi")
        XCTAssertTrue(model.canSave)
        let saved = await model.save()
        XCTAssertTrue(saved)
        if case .saved(let person) = model.status { XCTAssertEqual(person.name, "tobi") } else { XCTFail("\(model.status)") }

        model.text = "nobody"
        await model.resolve(InviteLink(code: "nobody")!)
        XCTAssertEqual(model.status, .unknown)
        XCTAssertFalse(model.canSave)
    }

    @MainActor
    func testAFriendFromAnInviteLinkNeverTypesTheName() async {
        // Tapped on the invite page before installing: the server's match fills the field in.
        let tapped = InviteCodeModel(api: TappedReferralAPI(code: "tobi"))
        await tapped.fillIn(opened: nil)
        XCTAssertEqual(tapped.text, "tobi")

        // The link opened the app: that wins, and the server is not asked.
        let opened = InviteCodeModel(api: TappedReferralAPI(code: "someone"))
        await opened.fillIn(opened: InviteLink(code: "Frank"))
        XCTAssertEqual(opened.text, "frank")

        // A download with no link, or a name already typed, is left alone.
        let organic = InviteCodeModel(api: TappedReferralAPI(code: nil))
        await organic.fillIn(opened: nil)
        XCTAssertEqual(organic.text, "")
        let typed = InviteCodeModel(api: TappedReferralAPI(code: "tobi"))
        typed.text = "ada"
        await typed.fillIn(opened: nil)
        XCTAssertEqual(typed.text, "ada")
    }
}

private struct TappedReferralAPI: ReferralAPI {
    let code: String?
    func overview() async throws -> ReferralOverview { try await FixtureReferralAPI().overview() }
    func setInviter(code: String) async throws -> ReferralJoined { try await FixtureReferralAPI().setInviter(code: code) }
    func lookup(code: String) async throws -> ReferralJoined { try await FixtureReferralAPI().lookup(code: code) }
    func matchTap() async throws -> String? { code }
}
