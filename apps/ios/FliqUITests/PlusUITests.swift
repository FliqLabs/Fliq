import XCTest

/// fliq Plus from Settings: the pitch, where the person stands, and the Face ID step for the payment.
final class PlusUITests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    @MainActor
    func testPlusOpensFromSettingsAndDraftsThePayment() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--onboarded", "--funded", "--dollar-wallet"]
        app.launch()

        XCTAssertTrue(app.buttons["home.addMoney"].waitForExistence(timeout: 8))
        app.buttons["Profile"].tap()
        let row = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "fliq Plus")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 5), "The Plus row is under Plan and friends")
        XCTAssertTrue(row.label.contains("3 free sends left"))
        row.tap()

        let headline = app.staticTexts["plus.headline"]
        XCTAssertTrue(headline.waitForExistence(timeout: 3))
        XCTAssertEqual(headline.label, "fliq Plus")
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "3 of 5 free sends left")).firstMatch.exists)
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "50 covered sends")).firstMatch.exists)
        let buy = app.buttons["plus.buy"]
        XCTAssertEqual(buy.label, "Get fliq Plus · $9.99")
        buy.tap()

        XCTAssertTrue(app.staticTexts["You're sending fliq Plus"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Send with Face ID"].exists)
    }

    @MainActor
    func testAMemberSeesPlusOnHomeAndIsNotSoldAgain() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--onboarded", "--funded", "--dollar-wallet", "--plus"]
        app.launch()

        XCTAssertTrue(app.buttons["home.addMoney"].waitForExistence(timeout: 8))
        XCTAssertTrue(app.staticTexts["Plus"].waitForExistence(timeout: 3), "The Plus tag sits by the wordmark")
        XCTAssertFalse(app.staticTexts["Get fliq Plus"].exists, "A member is not sold Plus again")
        app.buttons["Profile"].tap()
        let row = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "fliq Plus")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        XCTAssertTrue(row.label.contains("On until"))
        row.tap()
        XCTAssertTrue(app.staticTexts["plus.headline"].waitForExistence(timeout: 3))
        XCTAssertTrue(app.staticTexts["Your month of sends on us is on."].exists)
        XCTAssertTrue(app.buttons["plus.buy"].label.hasPrefix("Add another 30 days"))
    }
}
