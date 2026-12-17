import XCTest
@testable import Fliq

final class AccountGuessTests: XCTestCase {
    private let banks = [
        Institution(code: "000013", name: "GTBank"),
        Institution(code: "000014", name: "Access Bank"),
        Institution(code: "999992", name: "OPay"),
        Institution(code: "100033", name: "PalmPay"),
        Institution(code: "090405", name: "Moniepoint"),
        Institution(code: "090267", name: "Kuda"),
    ]

    func testAPhoneShapedNumberTriesTheAppsThatUsePhoneNumbersFirst() {
        let ranked = AccountGuess.rank("9162685945", in: banks, country: .ng, method: .bank)
        XCTAssertEqual(ranked.prefix(3).map(\.name), ["OPay", "PalmPay", "Moniepoint"])
        XCTAssertEqual(ranked.count, banks.count, "Every bank stays pickable")
    }

    func testANumberThatPassesTheCheckDigitPutsThatBankFirst() {
        // GTBank's CBN code is 058: 0,5,8 then 012345678 weighted 3,7,3 gives 215, so the check digit is 5.
        XCTAssertTrue(AccountGuess.passesNUBAN("0123456785", bank: banks[0]))
        XCTAssertFalse(AccountGuess.passesNUBAN("0123456789", bank: banks[0]))
        XCTAssertEqual(AccountGuess.rank("0123456785", in: banks, country: .ng, method: .bank).first?.name, "GTBank")
    }

    func testMobileMoneyFollowsThePhonePrefix() {
        let rwanda = [
            Institution(code: "AIRTRWPC", name: "Airtel Money", type: .mobileMoney, country: .rw),
            Institution(code: "MOMORWPC", name: "MTN MoMo", type: .mobileMoney, country: .rw),
        ]
        XCTAssertEqual(AccountGuess.rank("0788123456", in: rwanda, country: .rw, method: .mobileMoney).first?.name, "MTN MoMo")
        XCTAssertEqual(AccountGuess.rank("250731234567", in: rwanda, country: .rw, method: .mobileMoney).first?.name, "Airtel Money")
        XCTAssertTrue(AccountGuess.isConfident("0788123456", country: .rw, method: .mobileMoney))
        XCTAssertFalse(AccountGuess.isConfident("0123", country: .ke, method: .bank))
    }

    func testKenyanSafaricomAndAirtelNumbers() {
        XCTAssertEqual(AccountGuess.networks(for: "0712345678", in: .ke).first, "safaricom")
        XCTAssertEqual(AccountGuess.networks(for: "0733123456", in: .ke).first, "airtel")
        XCTAssertEqual(AccountGuess.networks(for: "0110123456", in: .ke).first, "safaricom")
    }
}
