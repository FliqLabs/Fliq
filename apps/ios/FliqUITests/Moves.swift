import XCTest

extension XCUIApplication {
    /// Home, Send, a new bank account in naira.
    @MainActor
    func sendToANewBank(file: StaticString = #filePath, line: UInt = #line) {
        openSend("Send to a new bank account", file: file, line: line)
        XCTAssertTrue(buttons["NGN"].waitForExistence(timeout: 3), file: file, line: line)
        buttons["NGN"].tap()
    }

    /// Home, Send, a wallet that isn't saved.
    @MainActor
    func sendToANewWallet(file: StaticString = #filePath, line: UInt = #line) {
        openSend("New wallet", file: file, line: line)
    }

    /// Home, Send, then one of its rows.
    @MainActor
    func openSend(_ row: String, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(buttons["home.send"].waitForExistence(timeout: 10), file: file, line: line)
        buttons["home.send"].tap()
        XCTAssertTrue(buttons[row].waitForExistence(timeout: 3), file: file, line: line)
        buttons[row].tap()
    }

    /// Home, Add money, one of its ways.
    @MainActor
    func addMoney(_ way: String, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(buttons["home.addMoney"].waitForExistence(timeout: 10), file: file, line: line)
        buttons["home.addMoney"].tap()
        XCTAssertTrue(buttons[way].waitForExistence(timeout: 3), file: file, line: line)
        buttons[way].tap()
    }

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
