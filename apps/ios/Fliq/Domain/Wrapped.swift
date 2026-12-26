import Foundation

/// `GET /wrapped`: the user's year on fliq, counted by the server from the same moves the Activity screen lists.
/// `available` is true only in the season (December and January) and once the user has a finished move in the year.
struct Wrapped: Codable, Sendable, Equatable {
    let year: Int
    let available: Bool
    let joinedAt: Date
    let firstMoveAt: Date?
    let moves: Int
    let daysActive: Int
    let usdIn: String
    let usdOut: String
    let usdMoved: String
    let cashOuts: CashOuts?
    let person: Person?
    let people: Int
    /// Finished moves per month, January first. Always twelve.
    let months: [Int]
    /// 1 is January.
    let topMonth: Int?
    /// 1 is Monday, 7 is Sunday.
    let busiestWeekday: Int?
    let friends: Int
    let points: Int
    let kind: String
    /// "Top 8%" of everyone who moved money on fliq in the year. Nil when there are too few people to rank.
    let rankPercent: Int?

    struct CashOuts: Codable, Sendable, Equatable {
        let count: Int
        let usd: String
        let local: Local
    }

    struct Local: Codable, Sendable, Equatable {
        let amount: String
        let currency: String
    }

    struct Person: Codable, Sendable, Equatable {
        let name: String
        let fliqName: String
        let photoUrl: String?
        let moves: Int
        let usd: String
    }
}

/// The five kinds of year. The server picks one; the words live here.
enum WrappedKind: String, Sendable {
    case plug, banker, connector, regular, earlyBird = "early_bird"

    var title: String {
        switch self {
        case .plug: "The Plug"
        case .banker: "The Banker"
        case .connector: "The Connector"
        case .regular: "The Regular"
        case .earlyBird: "The Early Bird"
        }
    }

    var line: String {
        switch self {
        case .plug: "People join fliq because of you."
        case .banker: "Dollars come in, your bank gets paid."
        case .connector: "Your money moves between people."
        case .regular: "fliq is part of your week."
        case .earlyBird: "You were here in fliq's first year."
        }
    }
}

/// The story Wrapped tells: which slides, in which order, and the words and numbers on each. A slide with nothing to
/// say is left out, so a quiet year gets a shorter story and never an empty receipt.
struct WrappedStory: Equatable, Sendable {
    let year: Int
    /// The fliq name on every receipt, "@frank".
    let account: String
    /// Short and the same every time for the same person and year, like a receipt number.
    let reference: String
    let slides: [Slide]

    enum Scene: String, Sendable, CaseIterable {
        case cover, dayOne, moved, person, bank, month, friends, kind, rank, summary
    }

    struct Slide: Equatable, Sendable, Identifiable {
        let scene: Scene
        /// The small line above the headline.
        let eyebrow: String
        /// The headline, two short lines.
        let title: String
        /// The chip in the receipt's top corner.
        let tag: String
        let body: Body
        var id: String { scene.rawValue }
    }

    enum Body: Equatable, Sendable {
        /// A small label, one big figure that counts up, an optional line under it, and up to two facts.
        case figure(label: String, figure: Figure, note: String?, facts: [Fact])
        case person(name: String, handle: String, photo: URL?, facts: [Fact], note: String?)
        case months(levels: [Int], top: Int, facts: [Fact])
        case rows([Fact])
    }

    /// A number the receipt counts up to, with what goes before and after it: "$" 2420.75, "Top " 8 "%".
    struct Figure: Equatable, Sendable {
        var prefix = ""
        let value: Double
        var suffix = ""
        var decimals = 0
        /// A figure that is words, not a number ("2 Nov", "The Plug"): shown as it is.
        var words: String?
        /// Counts down to the value instead of up, for a rank.
        var countsDown = false

        func text(at progress: Double) -> String {
            if let words { return words }
            let from = countsDown ? 100.0 : 0
            let now = from + (value - from) * min(max(progress, 0), 1)
            return prefix + Money.grouped(now, decimals: decimals) + suffix
        }

        var final: String { text(at: 1) }
    }

    struct Fact: Equatable, Sendable, Identifiable {
        let label: String
        let value: String
        var id: String { label }
    }

    init(_ wrapped: Wrapped, account: String, calendar: Calendar = WrappedStory.lagos) {
        year = wrapped.year
        self.account = account
        reference = Self.reference(account: account, year: wrapped.year)
        let kind = WrappedKind(rawValue: wrapped.kind) ?? .earlyBird
        let moved = Self.dollars(wrapped.usdMoved)
        let joined = Self.day(wrapped.joinedAt, calendar)
        var slides: [Slide] = []

        slides.append(Slide(
            scene: .cover, eyebrow: "fliq Wrapped", title: "Your \(wrapped.year).\nWe kept the receipt.", tag: "Wrapped \(wrapped.year)",
            body: .figure(
                label: wrapped.moves == 1 ? "Money move" : "Money moves", figure: Figure(value: Double(wrapped.moves)), note: nil,
                facts: [Fact(label: "Days active", value: Money.grouped(wrapped.daysActive)), Fact(label: "On fliq since", value: joined)]
            )
        ))

        slides.append(Slide(
            scene: .dayOne, eyebrow: "Day one", title: "It started on\n\(joined).", tag: "Joined",
            body: .figure(
                label: "Joined fliq", figure: Figure(value: 0, words: joined),
                note: wrapped.firstMoveAt.map { Self.firstMove($0, after: wrapped.joinedAt, calendar) }, facts: []
            )
        ))

        slides.append(Slide(
            scene: .moved, eyebrow: "Your money", title: "You moved\n$\(Money.grouped(moved, decimals: 0)).", tag: "Moved",
            body: .figure(
                label: "Dollars moved", figure: Figure(prefix: "$", value: moved, decimals: 2), note: nil,
                facts: [
                    Fact(label: "In", value: "$" + Money.grouped(Self.dollars(wrapped.usdIn), decimals: 2)),
                    Fact(label: "Out", value: "$" + Money.grouped(Self.dollars(wrapped.usdOut), decimals: 2)),
                ]
            )
        ))

        if let person = wrapped.person {
            slides.append(Slide(
                scene: .person, eyebrow: "Your person", title: "\(Self.first(person.name)) was\nyour person.", tag: "Top person",
                body: .person(
                    name: person.name, handle: "@" + person.fliqName, photo: person.photoUrl.flatMap(URL.init(string:)),
                    facts: [
                        Fact(label: "Moves together", value: Money.grouped(person.moves)),
                        Fact(label: "Dollars", value: "$" + Money.grouped(Self.dollars(person.usd), decimals: 2)),
                    ],
                    note: wrapped.people > 1 ? "\(wrapped.people) people on fliq moved money with you." : nil
                )
            ))
        }

        if let cashOuts = wrapped.cashOuts, cashOuts.count > 0 {
            let symbol = Currency(rawValue: cashOuts.local.currency.lowercased())?.symbol ?? cashOuts.local.currency + " "
            slides.append(Slide(
                scene: .bank, eyebrow: "To your bank", title: "Straight to\nthe bank.", tag: "Cash-outs",
                body: .figure(
                    label: "Cashed out", figure: Figure(prefix: symbol, value: Self.dollars(cashOuts.local.amount).rounded(.down)), note: nil,
                    facts: [
                        Fact(label: "Cash-outs", value: Money.grouped(cashOuts.count)),
                        Fact(label: "In dollars", value: "$" + Money.grouped(Self.dollars(cashOuts.usd), decimals: 2)),
                    ]
                )
            ))
        }

        if let top = wrapped.topMonth, wrapped.months.indices.contains(top - 1) {
            var facts = [Fact(label: "Moves that month", value: Money.grouped(wrapped.months[top - 1]))]
            if let weekday = wrapped.busiestWeekday.flatMap({ Self.weekday($0, calendar) }) { facts.append(Fact(label: "Busiest day", value: weekday)) }
            slides.append(Slide(
                scene: .month, eyebrow: "Your month", title: "\(Self.month(top, calendar))\ndid the most.", tag: "Busiest month",
                body: .months(levels: wrapped.months, top: top, facts: facts)
            ))
        }

        if wrapped.friends > 0 {
            slides.append(Slide(
                scene: .friends, eyebrow: "Your circle", title: "You brought\n\(wrapped.friends) \(wrapped.friends == 1 ? "friend" : "friends").", tag: "Invites",
                body: .figure(
                    label: "Joined with your link", figure: Figure(value: Double(wrapped.friends)), note: nil,
                    facts: wrapped.points > 0 ? [Fact(label: "Points earned", value: Money.grouped(wrapped.points))] : []
                )
            ))
        }

        slides.append(Slide(
            scene: .kind, eyebrow: "Your fliq type", title: "You are\n\(kind.title).", tag: "Type",
            body: .figure(label: "Your type in \(wrapped.year)", figure: Figure(value: 0, words: kind.title), note: kind.line, facts: [])
        ))

        // A rank is only worth a slide when it is a good one.
        if let rank = wrapped.rankPercent, rank <= 50 {
            slides.append(Slide(
                scene: .rank, eyebrow: "Your rank", title: "Top \(rank)%\non fliq.", tag: "Rank",
                body: .figure(
                    label: "Of everyone who moved money on fliq", figure: Figure(prefix: "Top ", value: Double(rank), suffix: "%", countsDown: true),
                    note: "Counted by money moves in \(wrapped.year).", facts: []
                )
            ))
        }

        var rows = [
            Fact(label: "Money moved", value: "$" + Money.grouped(moved, decimals: 2)),
            Fact(label: "Money moves", value: Money.grouped(wrapped.moves)),
            Fact(label: "Days active", value: Money.grouped(wrapped.daysActive)),
        ]
        if let cashOuts = wrapped.cashOuts, cashOuts.count > 0 {
            let symbol = Currency(rawValue: cashOuts.local.currency.lowercased())?.symbol ?? cashOuts.local.currency + " "
            rows.append(Fact(label: "Cashed out", value: symbol + Money.grouped(Self.dollars(cashOuts.local.amount).rounded(.down), decimals: 0)))
        }
        if let person = wrapped.person { rows.append(Fact(label: "Top person", value: "@" + person.fliqName)) }
        if wrapped.friends > 0 { rows.append(Fact(label: "Friends invited", value: Money.grouped(wrapped.friends))) }
        rows.append(Fact(label: "Type", value: kind.title))
        slides.append(Slide(scene: .summary, eyebrow: "fliq Wrapped \(wrapped.year)", title: "My year,\none receipt.", tag: "Wrapped \(wrapped.year)", body: .rows(rows)))

        self.slides = slides
    }

    /// The server counts days and months in Lagos time, so the app names them in Lagos time too.
    static let lagos: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Africa/Lagos") ?? .gmt
        calendar.locale = Locale(identifier: "en_GB")
        return calendar
    }()

    static func dollars(_ text: String) -> Double { Double(text) ?? 0 }

    /// "2 Nov".
    static func day(_ date: Date, _ calendar: Calendar) -> String {
        var style = Date.FormatStyle.dateTime.day().month(.abbreviated)
        style.calendar = calendar
        style.timeZone = calendar.timeZone
        style.locale = calendar.locale ?? Locale(identifier: "en_GB")
        return date.formatted(style)
    }

    static func month(_ number: Int, _ calendar: Calendar) -> String {
        let names = calendar.standaloneMonthSymbols
        return names.indices.contains(number - 1) ? names[number - 1] : ""
    }

    /// 1 is Monday. `weekdaySymbols` starts on Sunday.
    static func weekday(_ number: Int, _ calendar: Calendar) -> String? {
        let names = calendar.standaloneWeekdaySymbols
        guard (1...7).contains(number), names.count == 7 else { return nil }
        return names[number % 7]
    }

    static func firstMove(_ first: Date, after joined: Date, _ calendar: Calendar) -> String {
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: joined), to: calendar.startOfDay(for: first)).day ?? 0
        switch days {
        case ...0: return "First money move: the same day."
        case 1: return "First money move: the next day."
        default: return "First money move: \(days) days later."
        }
    }

    /// The first word of a name, so a headline stays two short lines.
    static func first(_ name: String) -> String {
        name.split(separator: " ").first.map(String.init) ?? name
    }

    /// "FW26-4F2A": the year and four characters worked out from the name, the same on every phone.
    static func reference(account: String, year: Int) -> String {
        var hash: UInt32 = 2_166_136_261
        for byte in "\(account.lowercased())#\(year)".utf8 { hash = (hash ^ UInt32(byte)) &* 16_777_619 }
        let code = String(hash % 65_536, radix: 16, uppercase: true)
        return "FW\(year % 100)-" + String(repeating: "0", count: max(0, 4 - code.count)) + code
    }
}
