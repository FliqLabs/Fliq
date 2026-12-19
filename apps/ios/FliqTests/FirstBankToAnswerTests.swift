import XCTest
@testable import Fliq

final class FirstBankToAnswerTests: XCTestCase {
    private func account(_ bank: String) -> VerifiedAccount {
        VerifiedAccount(bank: bank, number: "0123456789", accountName: "DARA OKONKWO", institution: bank)
    }

    func testASlowBankDoesNotHoldUpTheOneThatAnswered() async {
        let opay = account("OPay")
        let start = ContinuousClock.now
        let result = await BankSearch.run(count: 3) { rank in
            if rank == 0 { return .knows(opay) }
            try? await Task.sleep(for: .seconds(30))
            return .noAnswer
        }
        XCTAssertEqual(result.match?.0, 0)
        XCTAssertLessThan(ContinuousClock.now - start, .seconds(2))
    }

    func testALikelierBankStuckOnlyGetsAMoment() async {
        let kuda = account("Kuda")
        let start = ContinuousClock.now
        let result = await BankSearch.run(count: 3) { rank in
            if rank == 2 { return .knows(kuda) }
            try? await Task.sleep(for: .seconds(30))
            return .noAnswer
        }
        XCTAssertEqual(result.match?.0, 2)
        XCTAssertLessThan(ContinuousClock.now - start, .seconds(3))
    }

    func testTheLikelierBankWinsWhenBothAnswer() async {
        let opay = account("OPay"), palmpay = account("PalmPay")
        let result = await BankSearch.run(count: 2, grace: .seconds(5)) { rank in
            if rank == 1 { return .knows(palmpay) }
            try? await Task.sleep(for: .milliseconds(100))
            return .knows(opay)
        }
        XCTAssertEqual(result.match?.0, 0)
    }

    func testItGivesUpWhenNobodyAnswers() async {
        let result = await BankSearch.run(count: 2, patience: .milliseconds(200)) { rank in
            if rank == 0 { return .unknown }
            try? await Task.sleep(for: .seconds(30))
            return .noAnswer
        }
        XCTAssertNil(result.match)
        XCTAssertEqual(result.unknown, [0], "A bank that never answered isn't ruled out")
    }
}
