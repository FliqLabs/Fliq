import Foundation

/// `GET /referrals`: the user's invite code and link, what inviting has earned, and the friends they brought in.
struct ReferralOverview: Codable, Sendable, Equatable {
    let enabled: Bool
    /// The limited offer invites are running under, if any. `enabled` goes false once it has ended.
    var offer: ReferralOffer?
    let code: String?
    let link: String?
    let inviterUsd: String
    let friendUsd: String
    /// Points per friend who makes their first move, and what the friend gets. Doubled on fliq Plus.
    let inviterPoints: Int
    let friendPoints: Int
    let qualifyUsd: String
    let windowDays: Int
    let invited: Int
    let qualified: Int
    let earnedUsd: String
    let thisMonthUsd: String
    /// Points inviting has earned, all time and this month, and the whole balance from everything.
    let points: Int
    let thisMonthPoints: Int
    let totalPoints: Int
    let friends: [ReferralFriend]
    let inviter: ReferralPerson?
    let canSetInviter: Bool

    var url: URL? { link.flatMap(URL.init(string:)) }
    var earned: TokenAmount { TokenAmount(decimalString: earnedUsd) ?? .zero }
    var thisMonth: TokenAmount { TokenAmount(decimalString: thisMonthUsd) ?? .zero }
    /// "$1" rather than "$1.00" in headlines.
    static func whole(_ usd: String) -> String {
        guard let amount = TokenAmount(decimalString: usd) else { return "$" + usd }
        let cents = amount.baseUnits % TokenAmount.base
        return cents == 0 ? "$\(amount.baseUnits / TokenAmount.base)" : "$" + Money.dollars(amount)
    }
}

/// A limited invite offer (24 Dec 2026): invites take new friends until `endsAt`. The Christmas one ends on 3 January.
struct ReferralOffer: Codable, Sendable, Equatable {
    let name: String
    let endsAt: Date

    var isChristmas: Bool { name == "christmas" }
    var title: String { isChristmas ? "Christmas offer" : "Limited offer" }

    /// "Ends 3 Jan" while it is more than a week away, then a countdown in days, then "Ends today".
    func endsLine(now: Date = .now, calendar: Calendar = .current) -> String {
        guard endsAt > now else { return "Ended" }
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: now), to: calendar.startOfDay(for: endsAt)).day ?? 0
        switch days {
        case ...0: return "Ends today"
        case 1: return "Ends tomorrow"
        case 2...7: return "Ends in \(days) days"
        default:
            var style = Date.FormatStyle.dateTime.day().month(.abbreviated)
            style.calendar = calendar
            style.locale = calendar.locale ?? .current
            style.timeZone = calendar.timeZone
            return "Ends \(endsAt.formatted(style))"
        }
    }
}

struct ReferralPerson: Codable, Sendable, Equatable, Hashable {
    let name: String?
    let displayName: String?
    let photoUrl: String?

    var shownName: String { displayName ?? name.map { "@" + $0 } ?? "A friend" }
    var photoURL: URL? { photoUrl.flatMap(URL.init(string:)) }
}

struct ReferralFriend: Codable, Sendable, Equatable, Hashable, Identifiable {
    enum Status: String, Codable, Sendable { case joined, qualified, paid, refused, expired }

    let name: String?
    let displayName: String?
    let photoUrl: String?
    let status: Status
    let joinedAt: Date
    let earnedUsd: String
    let points: Int

    var id: String { (name ?? displayName ?? "") + joinedAt.description }
    var person: ReferralPerson { ReferralPerson(name: name, displayName: displayName, photoUrl: photoUrl) }
}

/// `PUT /referrals/inviter` and `GET /referrals/{code}`: who the code belongs to and what the friend earns.
struct ReferralJoined: Codable, Sendable, Equatable {
    let inviter: ReferralPerson
    let friendUsd: String
    let friendPoints: Int
    let qualifyUsd: String
}

/// An invite link: `https://fliq.cash/i/{code}` or `fliq://invite/{code}`. The code is the inviter's fliq name.
struct InviteLink: Equatable, Hashable, Sendable {
    let code: String

    init?(code: String) {
        let lower = code.lowercased()
        guard (1...64).contains(lower.count), lower.unicodeScalars.allSatisfy(Self.allowed.contains) else { return nil }
        self.code = lower
    }

    init?(_ url: URL) {
        var parts = url.pathComponents.filter { $0 != "/" }
        switch url.scheme?.lowercased() {
        case "fliq":
            guard url.host?.lowercased() == "invite" else { return nil }
        case "https":
            let host = url.host?.lowercased() ?? ""
            guard host == "fliq.cash" || host == "www.fliq.cash", parts.first?.lowercased() == "i" else { return nil }
            parts.removeFirst()
        default:
            return nil
        }
        guard parts.count == 1, let first = parts.first else { return nil }
        self.init(code: first)
    }

    /// A code typed or pasted by hand: a bare name, or a whole link.
    init?(typed text: String) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if let url = URL(string: trimmed), url.scheme != nil, let link = InviteLink(url) {
            self = link
        } else {
            self.init(code: trimmed.hasPrefix("@") ? String(trimmed.dropFirst()) : trimmed)
        }
    }

    private static let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-_"))
}
