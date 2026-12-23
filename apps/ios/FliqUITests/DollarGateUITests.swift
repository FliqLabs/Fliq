import XCTest

/// An account still on the NEAR vault cannot reach Home until it has set up its dollar account.
final class DollarGateUITests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    @MainActor
    func testVaultAccountMustSetUpItsDollarAccountFirst() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--onboarded", "--vault-account"]
        app.launch()

        XCTAssertTrue(app.staticTexts["Set up your dollar account"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["home.addMoney"].isHittable, "Home stays behind the gate")

        app.swipeDown()
        XCTAssertTrue(app.staticTexts["Set up your dollar account"].exists, "The gate cannot be swiped away")

        app.buttons["Continue with Face ID"].tap()
        XCTAssertTrue(app.buttons["home.addMoney"].waitForExistence(timeout: 10), "Home opens once the account is on dollars")
    }
}
