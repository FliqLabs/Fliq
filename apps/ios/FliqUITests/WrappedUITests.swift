import XCTest

/// fliq Wrapped from the Home card: the cover waits for Play, taps move through the receipts, the last one offers
/// the way back, and a slide opens the share sheet.
final class WrappedUITests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    @MainActor
    func testTheYearPlaysAsAStoryFromTheHomeCard() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--onboarded", "--named", "--funded", "--wrapped"]
        app.launch()

        let card = app.buttons["home.card.wrapped"]
        XCTAssertTrue(card.waitForExistence(timeout: 10))
        snap("w00-home")
        card.tap()

        let play = app.buttons["wrapped.play"]
        XCTAssertTrue(play.waitForExistence(timeout: 5))
        sleep(2)
        snap("w01-cover")
        play.tap()
        usleep(300_000)
        snap("w02-printing")
        sleep(2)
        snap("w03-slide")

        // A hold stops the story and lifting the finger does not count as a tap: the slide stays.
        let next = app.coordinate(withNormalizedOffset: CGVector(dx: 0.85, dy: 0.45))
        let dayOne = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "It started on")).firstMatch
        XCTAssertTrue(dayOne.exists)
        next.press(forDuration: 1.5)
        XCTAssertTrue(dayOne.exists)

        // The fixture year has ten slides: eight more taps on the right reach the last one.
        for step in 0..<8 {
            next.tap()
            sleep(2)
            snap("w\(String(format: "%02d", 4 + step))-slide")
        }
        XCTAssertTrue(app.buttons["Back to fliq"].waitForExistence(timeout: 3))

        // The left side goes back one, to a slide that can be shared.
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.1, dy: 0.45)).tap()
        let share = app.buttons["wrapped.share"]
        XCTAssertTrue(share.waitForExistence(timeout: 3))
        share.tap()
        sleep(3)
        snap("w12-share")
    }

    private func snap(_ name: String) {
        let png = XCUIScreen.main.screenshot().pngRepresentation
        add(XCTAttachment(data: png, uniformTypeIdentifier: "public.png"))
        guard let dir = ProcessInfo.processInfo.environment["SCREENSHOT_DIR"] else { return }
        try? png.write(to: URL(fileURLWithPath: dir).appendingPathComponent("\(name).png"))
    }
}
