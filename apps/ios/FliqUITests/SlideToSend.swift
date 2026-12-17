import XCTest

extension XCUIApplication {
    /// Drags the thumb on Confirm all the way across, the way a person sends.
    @MainActor
    func slideToSend(file: StaticString = #filePath, line: UInt = #line) {
        let slide = buttons["quote.send"]
        XCTAssertTrue(slide.waitForExistence(timeout: 3), "Confirm has the slide", file: file, line: line)
        let thumb = slide.coordinate(withNormalizedOffset: CGVector(dx: 0.08, dy: 0.5))
        let end = slide.coordinate(withNormalizedOffset: CGVector(dx: 1, dy: 0.5))
        thumb.press(forDuration: 0.05, thenDragTo: end, withVelocity: 900, thenHoldForDuration: 0)
    }
}
