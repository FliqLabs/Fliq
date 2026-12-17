import Foundation

/// Matches what Activity says came in with what the balance really did, so nobody is told they received money they can't
/// see. Every amount is in millionths of a dollar.
struct ArrivalLedger {
    /// How long a rise waits for the row that explains it, and a row for its rise.
    static let patience: TimeInterval = 60
    private static let keepsRise: TimeInterval = 180
    private static let ownMoneyFor: TimeInterval = 180
    private static let afterFall: TimeInterval = 60
    /// One cent: anything less is rounding.
    private static let least: Int64 = 10_000

    private var balance: Int64?
    private var risen: Int64 = 0
    private var risenAt = Date.distantPast
    /// The part of the rise that could be money nobody listed.
    private var unlisted: Int64 = 0
    private var ownUntil = Date.distantPast
    private var known: Set<String>?
    /// Rows listed as received that the balance hasn't shown yet, since when.
    private var waiting: [String: Date] = [:]

    var hasStarted: Bool { known != nil }
    var isWaiting: Bool { !waiting.isEmpty }

    mutating func start(with keys: [String]) {
        if known == nil { known = Set(keys) }
    }

    mutating func startOver() {
        balance = nil
        risen = 0
        unlisted = 0
    }

    mutating func expectOwnMoney(now: Date = .now) {
        ownUntil = max(ownUntil, now.addingTimeInterval(Self.ownMoneyFor))
        unlisted = 0
    }

    mutating func read(_ units: Int64, now: Date) -> Bool {
        defer { balance = units }
        if risen > 0, now.timeIntervalSince(risenAt) > Self.keepsRise { risen = 0; unlisted = 0 }
        guard let balance else { return false }
        if units < balance {
            // Money just left. A lagging read can show the old balance again for a moment: that isn't money received.
            ownUntil = max(ownUntil, now.addingTimeInterval(Self.afterFall))
            unlisted = max(0, unlisted - (balance - units))
        }
        guard units > balance else { return false }
        risen += units - balance
        risenAt = now
        if now >= ownUntil { unlisted += units - balance }
        return true
    }

    func isNews(_ key: String) -> Bool { known.map { !$0.contains(key) } ?? false }

    /// A row says it is in: true when the balance shows it. After `patience` the row stops being news.
    mutating func take(_ units: Int64, for key: String, now: Date) -> Bool {
        guard isNews(key) else { return false }
        if units > 0, risen >= units / 10 * 9 {
            use(units, for: key)
            return true
        }
        let since = waiting[key] ?? now
        waiting[key] = since
        if now.timeIntervalSince(since) >= Self.patience { settle(key) }
        return false
    }

    /// The balance can show the money before the row does. Only a rise of about that size counts.
    mutating func takeEarly(_ units: Int64, for key: String) -> Int64? {
        guard units > 0, risen >= units / 10 * 9, risen <= units / 10 * 11 else { return nil }
        let landed = risen
        use(landed, for: key)
        return landed
    }

    /// Refunds that weren't there before explain a rise.
    mutating func absorb(_ refunds: [String], now: Date) {
        let fresh = refunds.filter(isNews)
        guard !fresh.isEmpty else { return }
        known?.formUnion(fresh)
        risen = 0
        expectOwnMoney(now: now)
    }

    mutating func takeUnlisted(now: Date) -> Int64? {
        guard waiting.isEmpty, now >= ownUntil, unlisted >= Self.least else { return nil }
        defer { risen = 0; unlisted = 0 }
        return unlisted
    }

    private mutating func use(_ units: Int64, for key: String) {
        risen = max(0, risen - units)
        // What is left of a rounding difference is not another payment.
        if risen < max(units / 10, Self.least) { risen = 0 }
        unlisted = min(unlisted, risen)
        settle(key)
    }

    private mutating func settle(_ key: String) {
        waiting[key] = nil
        known?.insert(key)
    }
}
