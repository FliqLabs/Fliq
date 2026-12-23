import XCTest

/// Screens that have to fit a 6.1 inch phone (iPhone 14 Pro, 15, 16): titles clear of the Back button, keypads on screen.
final class SmallScreenUITests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    @MainActor
    func testBankDepositAmountKeepsTheKeypadAndHeaderOnScreen() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--onboarded"]
        app.launch()

        app.addMoney("Bank transfer")
        XCTAssertTrue(app.staticTexts["Amount in naira"].waitForExistence(timeout: 3))

        let screen = app.windows.firstMatch.frame
        let zero = app.buttons["0"]
        XCTAssertTrue(zero.isHittable, "The 0 key is on screen")
        XCTAssertLessThanOrEqual(zero.frame.maxY, screen.maxY, "Keypad is not pushed off the bottom")

        let header = app.staticTexts["Add money · Nigeria"]
        XCTAssertTrue(header.exists)
        let back = app.navigationBars.buttons.firstMatch
        XCTAssertFalse(header.frame.intersects(back.frame), "Header \(header.frame) sits clear of Back \(back.frame)")
        XCTAssertGreaterThanOrEqual(header.frame.minY, screen.minY)
    }

    @MainActor
    func testNewRecipientTitleSitsUnderTheBackButton() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--onboarded"]
        app.launch()

        app.openSend("Send to a new bank account")
        let title = app.staticTexts["What currency should they receive?"]
        XCTAssertTrue(title.waitForExistence(timeout: 3))
        let back = app.buttons["Back"].firstMatch
        XCTAssertTrue(back.waitForExistence(timeout: 2))
        XCTAssertGreaterThanOrEqual(title.frame.minY, back.frame.maxY - 2, "Title \(title.frame) starts under Back \(back.frame)")
    }
}
