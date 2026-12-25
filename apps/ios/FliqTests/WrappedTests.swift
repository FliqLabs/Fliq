import SwiftUI
import XCTest
@testable import Fliq

final class WrappedTests: XCTestCase {
    private func date(_ text: String) -> Date { ISO8601DateFormatter().date(from: text)! }

    /// A full year: every slide has something to say.
    private func full(
        moves: Int = 47, cashOuts: Wrapped.CashOuts? = .init(count: 12, usd: "640.00", local: .init(amount: "1004800.50", currency: "NGN")),
        person: Wrapped.Person? = .init(name: "Tobi Adeyemi", fliqName: "tobi", photoUrl: nil, moves: 9, usd: "310.00"),
        topMonth: Int? = 12, weekday: Int? = 5, friends: Int = 4, points: Int = 350, kind: String = "connector", rank: Int? = 8
    ) -> Wrapped {
        Wrapped(
            year: 2026, available: true, joinedAt: date("2026-11-02T09:14:00Z"), firstMoveAt: date("2026-11-04T18:20:00Z"),
            moves: moves, daysActive: 23, usdIn: "1240.50", usdOut: "1180.25", usdMoved: "2420.75", cashOuts: cashOuts, person: person,
            people: 6, months: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 18, 29], topMonth: topMonth, busiestWeekday: weekday, friends: friends,
            points: points, kind: kind, rankPercent: rank
        )
    }

    func testTheFixtureDecodesAndTellsTheWholeStory() throws {
        let wrapped: Wrapped = try FixtureClient(bundle: .main).load("wrapped.year")
        XCTAssertTrue(wrapped.available)
        XCTAssertEqual(wrapped.months.count, 12)
        let story = WrappedStory(wrapped, account: "@olien")
        XCTAssertEqual(story.slides.map(\.scene), [.cover, .dayOne, .moved, .person, .bank, .month, .friends, .kind, .rank, .summary])
    }

    func testAQuietYearGetsAShorterStoryThatStillStartsAndEnds() {
        let story = WrappedStory(full(moves: 1, cashOuts: nil, person: nil, topMonth: nil, weekday: nil, friends: 0, points: 0, kind: "early_bird", rank: nil), account: "@ada")
        XCTAssertEqual(story.slides.map(\.scene), [.cover, .dayOne, .moved, .kind, .summary])
        guard case .rows(let rows) = story.slides.last?.body else { return XCTFail("The last slide lists the year") }
        XCTAssertEqual(rows.map(\.label), ["Money moved", "Money moves", "Days active", "Type"])
        XCTAssertEqual(rows.last?.value, "The Early Bird")
    }

    func testARankIsOnlyShownWhenItIsInTheTopHalf() {
        XCTAssertTrue(WrappedStory(full(rank: 50), account: "@a").slides.contains { $0.scene == .rank })
        XCTAssertFalse(WrappedStory(full(rank: 51), account: "@a").slides.contains { $0.scene == .rank })
    }

    func testTheWordsOnTheSlides() {
        let story = WrappedStory(full(), account: "@olien")
        func slide(_ scene: WrappedStory.Scene) -> WrappedStory.Slide { story.slides.first { $0.scene == scene }! }
        XCTAssertEqual(slide(.dayOne).title, "It started on\n2 Nov.")
        XCTAssertEqual(slide(.moved).title, "You moved\n$2,421.")
        // A long name keeps the headline to two short lines.
        XCTAssertEqual(slide(.person).title, "Tobi was\nyour person.")
        XCTAssertEqual(slide(.month).title, "December\ndid the most.")
        XCTAssertEqual(slide(.friends).title, "You brought\n4 friends.")
        XCTAssertEqual(slide(.kind).title, "You are\nThe Connector.")
        XCTAssertEqual(slide(.rank).title, "Top 8%\non fliq.")
        guard case .figure(_, let figure, let note, _) = slide(.dayOne).body else { return XCTFail() }
        XCTAssertEqual(figure.final, "2 Nov")
        XCTAssertEqual(note, "First money move: 2 days later.")
        guard case .months(_, let top, let facts) = slide(.month).body else { return XCTFail() }
        XCTAssertEqual(top, 12)
        XCTAssertEqual(facts.map(\.value), ["29", "Friday"])
        guard case .figure(_, let bank, _, let bankFacts) = slide(.bank).body else { return XCTFail() }
        XCTAssertEqual(bank.final, "₦1,004,800")
        XCTAssertEqual(bankFacts.map(\.value), ["12", "$640.00"])
        XCTAssertEqual(WrappedStory(full(friends: 1), account: "@a").slides.first { $0.scene == .friends }?.title, "You brought\n1 friend.")
    }

    func testFiguresCountUpToTheirValueAndARankCountsDown() {
        let dollars = WrappedStory.Figure(prefix: "$", value: 2420.75, decimals: 2)
        XCTAssertEqual(dollars.text(at: 0), "$0.00")
        XCTAssertEqual(dollars.text(at: 0.5), "$1,210.38")
        XCTAssertEqual(dollars.text(at: 1), "$2,420.75")
        XCTAssertEqual(dollars.text(at: 4), "$2,420.75")
        let rank = WrappedStory.Figure(prefix: "Top ", value: 8, suffix: "%", countsDown: true)
        XCTAssertEqual(rank.text(at: 0), "Top 100%")
        XCTAssertEqual(rank.text(at: 1), "Top 8%")
        XCTAssertEqual(WrappedStory.Figure(value: 0, words: "The Plug").text(at: 0.3), "The Plug")
    }

    func testDaysAreNamedInLagosTime() {
        // 23:30 UTC on the 1st is already the 2nd in Lagos.
        XCTAssertEqual(WrappedStory.day(date("2026-11-01T23:30:00Z"), WrappedStory.lagos), "2 Nov")
        XCTAssertEqual(WrappedStory.weekday(1, WrappedStory.lagos), "Monday")
        XCTAssertEqual(WrappedStory.weekday(7, WrappedStory.lagos), "Sunday")
        XCTAssertNil(WrappedStory.weekday(0, WrappedStory.lagos))
        XCTAssertEqual(WrappedStory.firstMove(date("2026-11-02T20:00:00Z"), after: date("2026-11-02T09:00:00Z"), WrappedStory.lagos), "First money move: the same day.")
        XCTAssertEqual(WrappedStory.firstMove(date("2026-11-03T08:00:00Z"), after: date("2026-11-02T09:00:00Z"), WrappedStory.lagos), "First money move: the next day.")
    }

    func testTheReferenceIsTheSameEveryTimeAndDiffersByPersonAndYear() {
        let mine = WrappedStory.reference(account: "@olien", year: 2026)
        XCTAssertEqual(mine, WrappedStory.reference(account: "@Olien", year: 2026))
        XCTAssertTrue(mine.hasPrefix("FW26-"))
        XCTAssertEqual(mine.count, 9)
        XCTAssertNotEqual(mine, WrappedStory.reference(account: "@tobi", year: 2026))
        XCTAssertNotEqual(mine, WrappedStory.reference(account: "@olien", year: 2027))
    }

    func testAnUnknownKindFromANewerServerStillHasWords() {
        let story = WrappedStory(full(kind: "something_new"), account: "@a")
        XCTAssertEqual(story.slides.first { $0.scene == .kind }?.title, "You are\nThe Early Bird.")
        for kind in ["plug", "banker", "connector", "regular", "early_bird"] { XCTAssertNotNil(WrappedKind(rawValue: kind)) }
    }

    /// Every slide draws as a picture to share, at the size a status takes. Set WRAPPED_SHOTS to a folder to keep them.
    @MainActor
    func testEverySlideDrawsAsAPictureToShare() throws {
        let story = WrappedStory(full(), account: "@olien")
        let keep = ProcessInfo.processInfo.environment["WRAPPED_SHOTS"].map { URL(fileURLWithPath: $0, isDirectory: true) }
        if let keep { try FileManager.default.createDirectory(at: keep, withIntermediateDirectories: true) }
        for slide in story.slides {
            let url = try WrappedPictures.picture(of: slide, in: story)
            let image = try XCTUnwrap(UIImage(contentsOfFile: url.path))
            XCTAssertEqual(image.size.width * image.scale, WrappedShareCard.width * 3)
            XCTAssertEqual(image.size.height * image.scale, WrappedShareCard.height * 3)
            if let keep {
                let copy = keep.appendingPathComponent(url.lastPathComponent)
                try? FileManager.default.removeItem(at: copy)
                try FileManager.default.copyItem(at: url, to: copy)
            }
        }
    }
}
