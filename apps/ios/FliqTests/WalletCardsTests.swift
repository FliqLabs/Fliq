import XCTest
@testable import Fliq

/// Home's cards for moving to a dollar wallet and for the identity details naira top-ups need.
@MainActor
final class WalletCardsTests: XCTestCase {
    override func tearDown() {
        MoneyRail.forget()
        super.tearDown()
    }

    func testIdentityIsAskedOnlyOnTheDollarWalletUntilSaved() async throws {
        let api = FixtureDollarAPI(hasWallet: true, kyc: .required)
        let environment = AppEnvironment(api: FixtureClient(), dollarAPI: api, rail: .dollar)
        await environment.refreshKyc()
        XCTAssertEqual(environment.kyc, .required)

        try await api.saveKyc(TopUpIdentity(firstName: "Tobi", lastName: "Adebayo", birthDate: .distantPast, document: .nin, number: "12345678901"))
        await environment.refreshKyc()
        XCTAssertEqual(environment.kyc, .done)
    }

    func testAVaultAccountIsNotAskedForIdentity() async {
        let environment = AppEnvironment(api: FixtureClient(), dollarAPI: FixtureDollarAPI(kyc: .required), rail: .vault)
        await environment.refreshKyc()
        XCTAssertNil(environment.kyc)
    }

    func testAVaultAccountSwitchesToItsNewWallet() async throws {
        let api = FixtureDollarAPI(hasWallet: false)
        let environment = AppEnvironment(api: FixtureClient(), dollarAPI: api, rail: .vault)
        await environment.checkRail()
        XCTAssertEqual(environment.rail, .vault)

        let options = try await api.walletOptions()
        _ = try await api.createWallet(challengeId: options.challengeId, credential: Data("{}".utf8))
        await environment.movedToDollarWallet()
        XCTAssertEqual(environment.rail, .dollar)
        XCTAssertEqual(environment.kyc, .required, "Asked next, on the card")
    }

    func testTheIdentityNeedsBothNamesAndElevenDigits() {
        var identity = TopUpIdentity.blank
        identity.firstName = "Tobi"
        identity.number = "12345678901"
        XCTAssertFalse(identity.isComplete)
        identity.lastName = " Adebayo "
        XCTAssertTrue(identity.isComplete)
        XCTAssertEqual(identity.fullName, "Tobi Adebayo")
        identity.number = "1234"
        XCTAssertFalse(identity.isComplete)
    }

    func testTheMoveWalksThroughItsStepsAndEndsOnTheWallet() async {
        let environment = AppEnvironment(api: FixtureClient(), dollarAPI: FixtureDollarAPI(hasWallet: false), rail: .vault)
        let seen = StepLog()
        let model = MoveDollarsModel(register: { _ in
            await seen.record(seen.model?.step)
            return (Data("{}".utf8), nil)
        })
        seen.model = model
        XCTAssertEqual(model.state(of: .faceID), .waiting)
        await model.run(environment)
        XCTAssertEqual(seen.steps, [.faceID], "Face ID is the step shown while the passkey is made")
        XCTAssertEqual(MoveDollarsModel.Step.allCases.map(model.state(of:)), [.done, .done, .done])
        XCTAssertTrue(model.isDone)
        XCTAssertEqual(environment.rail, .dollar)
        XCTAssertNil(model.problem)
    }

    func testCancellingFaceIDLeavesTheSheetAsItWas() async {
        let environment = AppEnvironment(api: FixtureClient(), dollarAPI: FixtureDollarAPI(hasWallet: false), rail: .vault)
        let model = MoveDollarsModel(register: { _ in throw PasskeyError.cancelled })
        await model.run(environment)
        XCTAssertNil(model.step)
        XCTAssertFalse(model.isDone)
        XCTAssertNil(model.problem)
        XCTAssertEqual(environment.rail, .vault)
    }

    func testTheTopUpShowsRoughlyWhatLandsAndHoldsTheLimit() {
        let model = NairaTopUpModel(api: FixtureDollarAPI(), rate: 1_500, needsIdentity: true)
        XCTAssertNil(model.dollarsEstimate)
        model.pick(15_000)
        XCTAssertEqual(model.dollarsEstimate, 10)
        XCTAssertEqual(model.naira, 15_000)
        XCTAssertTrue(model.needsIdentity)
        _ = model.type("5000001")
        XCTAssertTrue(model.isOverLimit)
        XCTAssertNil(model.naira, "Over ₦50,000 nothing can be asked for")
        model.identitySaved()
        XCTAssertFalse(model.needsIdentity)
    }
}

@MainActor
private final class StepLog {
    weak var model: MoveDollarsModel?
    private(set) var steps: [MoveDollarsModel.Step] = []

    func record(_ step: MoveDollarsModel.Step?) {
        if let step { steps.append(step) }
    }
}

/// The pay screen shows and copies Paycrest's exact naira, kobo included.
final class TopUpAmountTests: XCTestCase {
    func testKoboAreShownAndCopied() {
        XCTAssertEqual(TopUpPayingView.nairaText(Decimal(string: "10030.14")!), "₦10,030.14")
        XCTAssertEqual(TopUpPayingView.plain(Decimal(string: "10030.14")!), "10030.14")
    }

    func testWholeNairaHaveNoKobo() {
        XCTAssertEqual(TopUpPayingView.nairaText(Decimal(string: "3030")!), "₦3,030")
        XCTAssertEqual(TopUpPayingView.plain(Decimal(string: "3030.00")!), "3030")
    }
}
