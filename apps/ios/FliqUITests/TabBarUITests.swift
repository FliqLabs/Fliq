import XCTest

/// The tab bar must never cover a screen's own bottom bar.
final class TabBarUITests: XCTestCase {
    @MainActor
    func testTheInviteLinkBarSitsAboveTheTabs() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--onboarded", "--funded"]
        app.launch()

        let invite = app.buttons["tab.invite"]
        XCTAssertTrue(invite.waitForExistence(timeout: 5))
        invite.tap()
        let share = app.buttons["invite.share"]
        XCTAssertTrue(share.waitForExistence(timeout: 5))
        snap("invite-tab")

        let tabs = app.buttons["tab.home"].frame
        XCTAssertLessThanOrEqual(share.frame.maxY, tabs.minY, "The Share capsule must end above the tab bar")
    }

    private func snap(_ name: String) {
        let png = XCUIScreen.main.screenshot().pngRepresentation
        add(XCTAttachment(data: png, uniformTypeIdentifier: "public.png"))
        guard let dir = ProcessInfo.processInfo.environment["SCREENSHOT_DIR"] else { return }
        try? png.write(to: URL(fileURLWithPath: dir).appendingPathComponent("\(name).png"))
    }
}
