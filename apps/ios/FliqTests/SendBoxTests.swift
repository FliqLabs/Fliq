import XCTest
@testable import Fliq

final class SendBoxTests: XCTestCase {
    func testReadsAnAccountNumberWithSpacesOrDashes() {
        XCTAssertEqual(SendTarget.read("0123456789"), .bankNumber("0123456789"))
        XCTAssertEqual(SendTarget.read(" 012 345 6789 "), .bankNumber("0123456789"))
        XCTAssertEqual(SendTarget.read("0123-456-789"), .bankNumber("0123456789"))
    }

    func testShortNumberIsStillBeingTyped() {
        XCTAssertEqual(SendTarget.read("01234"), .partNumber(5))
        XCTAssertEqual(SendTarget.read("012345678901"), .unknown)
    }

    func testReadsAFliqName() {
        XCTAssertEqual(SendTarget.read("@dara"), .person("dara" + FliqName.suffix))
        XCTAssertEqual(SendTarget.read("Dara"), .person("dara" + FliqName.suffix))
    }

    func testReadsWalletAddresses() {
        let implicit = String(repeating: "a1", count: 32)
        XCTAssertEqual(SendTarget.read(implicit), .wallet(implicit))
        XCTAssertEqual(SendTarget.read("someone.near"), .wallet("someone.near"))
        let evm = "0x" + String(repeating: "ab", count: 20)
        XCTAssertEqual(SendTarget.read(evm), .wallet(evm))
    }

    func testRejectsTextItCannotRead() {
        XCTAssertEqual(SendTarget.read(""), .empty)
        XCTAssertEqual(SendTarget.read("pay me now"), .unknown)
    }

    @MainActor
    func testSavedAccountIsFoundWithoutAskingTheBanks() async {
        let saved = VerifiedAccount(bank: "058", number: "0123456789", accountName: "DARA OKAFOR", institution: "GTBank")
        let lookup = BankLookup(api: FixtureClient(), saved: [saved])
        await lookup.find("0123456789")
        XCTAssertEqual(lookup.state, .found([saved]))
    }

    @MainActor
    func testShowsTheFirstBankThatAnswersWithoutWaitingForTheRest() async {
        let lookup = BankLookup(api: FixtureClient(), saved: [])
        let started = Date()
        await lookup.find("8012345678")
        guard case .found(let accounts) = lookup.state else { return XCTFail("expected a match") }
        XCTAssertEqual(accounts.count, 1)
        XCTAssertEqual(accounts.first?.country, .ng)
        XCTAssertLessThan(Date().timeIntervalSince(started), BankLookup.stagger)
    }
}
