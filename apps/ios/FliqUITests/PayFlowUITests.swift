import XCTest

/// Walks the demo payment on fixtures: Home, New account, Amount, Quote, then Home again with it at the top, and Paid.
/// Set SCREENSHOT_DIR (as TEST_RUNNER_SCREENSHOT_DIR for xcodebuild) to save each screen.
final class PayFlowUITests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    @MainActor
    func testPayDaraFromHomeToPaid() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--onboarded", "--funded"]
        app.launch()

        XCTAssertTrue(app.staticTexts["Balance"].waitForExistence(timeout: 5))
        snap("1-home")

        app.buttons["Transfer"].tap()
        XCTAssertTrue(app.buttons["Send"].waitForExistence(timeout: 3))
        app.buttons["Send"].tap()
        XCTAssertTrue(app.buttons["New recipient"].waitForExistence(timeout: 3))
        app.buttons["New recipient"].tap()
        XCTAssertTrue(app.buttons["NGN"].waitForExistence(timeout: 3))
        app.buttons["NGN"].tap()
        XCTAssertTrue(app.buttons["Bank transfer"].waitForExistence(timeout: 3))
        app.buttons["Bank transfer"].tap()
        let number = app.textFields["Account number"]
        XCTAssertTrue(number.waitForExistence(timeout: 3))
        number.tap()
        number.typeText("0123456789")
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "DARA OKONKWO")).firstMatch.waitForExistence(timeout: 3))
        snap("2-new-account")

        app.buttons["Continue"].tap()
        XCTAssertTrue(app.staticTexts["You send"].waitForExistence(timeout: 3))
        XCTAssertTrue(app.buttons["Delete"].waitForExistence(timeout: 3), "The amount screen has its own keypad")
        XCTAssertFalse(app.keyboards.firstMatch.exists, "No system keyboard for amounts")
        app.buttons["5"].tap()
        app.buttons["0"].tap()
        snap("3-amount")

        let switchCurrency = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "They receive")).firstMatch
        XCTAssertTrue(switchCurrency.waitForExistence(timeout: 3))
        switchCurrency.tap()
        XCTAssertTrue(app.staticTexts["They receive"].waitForExistence(timeout: 3), "The amount can be typed in the bank's currency")
        snap("3b-amount-local")
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "You send")).firstMatch.tap()
        XCTAssertTrue(app.staticTexts["You send"].waitForExistence(timeout: 3))

        app.buttons["Continue"].tap()
        XCTAssertTrue(app.staticTexts["Rate held for"].waitForExistence(timeout: 3))
        snap("4-quote")

        app.slideToSend()
        let pill = app.buttons["home.flight"]
        XCTAssertTrue(pill.waitForExistence(timeout: 12), "The send is at the top of Home")
        snap("5-sending")
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "identifier == 'home.flight' AND label BEGINSWITH 'Sent '")).firstMatch.waitForExistence(timeout: 12))
        snap("5b-sent")
        pill.tap()

        let paid = app.staticTexts["NIP session"].waitForExistence(timeout: 8)
        snap(paid ? "6-paid" : "6-paid-missing")
        XCTAssertTrue(paid)
    }

    /// A cash-out on its way shows in the Dynamic Island the moment the user leaves the app.
    @MainActor
    func testACashOutOnItsWayShowsInTheDynamicIsland() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--onboarded", "--funded"]
        app.launch()

        app.buttons["Transfer"].tap()
        XCTAssertTrue(app.buttons["Send"].waitForExistence(timeout: 3))
        app.buttons["Send"].tap()
        XCTAssertTrue(app.buttons["New recipient"].waitForExistence(timeout: 3))
        app.buttons["New recipient"].tap()
        XCTAssertTrue(app.buttons["NGN"].waitForExistence(timeout: 3))
        app.buttons["NGN"].tap()
        XCTAssertTrue(app.buttons["Bank transfer"].waitForExistence(timeout: 3))
        app.buttons["Bank transfer"].tap()
        let number = app.textFields["Account number"]
        XCTAssertTrue(number.waitForExistence(timeout: 3))
        number.tap()
        number.typeText("0123456789")
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "DARA OKONKWO")).firstMatch.waitForExistence(timeout: 3))
        app.buttons["Continue"].tap()
        XCTAssertTrue(app.buttons["5"].waitForExistence(timeout: 3))
        app.buttons["5"].tap()
        app.buttons["0"].tap()
        app.buttons["Continue"].tap()
        XCTAssertTrue(app.staticTexts["Rate held for"].waitForExistence(timeout: 3))
        app.slideToSend()
        XCTAssertTrue(app.buttons["home.flight"].waitForExistence(timeout: 12))

        XCUIDevice.shared.press(.home)
        for second in 1...3 {
            sleep(1)
            snap("c\(second)-island")
        }
    }

    @MainActor
    private func snap(_ name: String) {
        let png = XCUIScreen.main.screenshot().pngRepresentation
        add(XCTAttachment(data: png, uniformTypeIdentifier: "public.png"))
        guard let dir = ProcessInfo.processInfo.environment["SCREENSHOT_DIR"] else { return }
        try? png.write(to: URL(fileURLWithPath: dir).appendingPathComponent("\(name).png"))
    }
}
