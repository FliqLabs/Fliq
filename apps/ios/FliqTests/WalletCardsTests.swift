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

        try await api.saveKyc(TopUpIdentity(fullName: "Tobi Adebayo", birthDate: .distantPast, document: .nin, number: "12345678901"))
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

    func testTheIdentityNeedsTwoNamesAndElevenDigits() {
        var identity = TopUpIdentity.blank
        identity.fullName = "Tobi"
        identity.number = "12345678901"
        XCTAssertFalse(identity.isComplete)
        identity.fullName = "Tobi Adebayo"
        XCTAssertTrue(identity.isComplete)
        identity.number = "1234"
        XCTAssertFalse(identity.isComplete)
    }
}
