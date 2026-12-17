import Foundation
import Observation
import UIKit

/// Money on the move. What the person just sent, from the moment Face ID passes until it lands: the coins crossing over, then the pill at
/// the top of Home that says Sending and, once it's really there, Sent. It lives above every screen, so leaving one
/// never stops it. Money coming in has the same pill: Receiving, then Received once the balance has gone up by it.
@MainActor
@Observable
final class MoneyInFlight {
    /// Where the money is going, as the card the coins drop into shows it.
    struct Place: Equatable {
        let name: String
        let image: String?
        let holder: String
        let detail: String
        var flag: String?
    }

    enum Source {
        case bank(PayFlow)
        case wallet(WalletSendModel)
        /// Read from Activity: sent before the app was last opened.
        case line(ActivityLine)
        /// Dollars that reached the balance with nothing in Activity to explain them, such as USDC sent straight to the
        /// wallet's Solana address.
        case balance
    }

    struct Trip {
        let id = UUID()
        /// "Dara Okonkwo", or a wallet's name.
        let to: String
        let dollars: Double
        let arriving: Double
        let symbol: String
        let decimals: Int
        /// What the stablecoins turn into on the way across.
        let coin: CoinFace
        let place: Place?
        let source: Source
        /// "₦68,816", as the pill says it.
        var amount: String
        var isIncoming = false
    }

    enum Outcome: Equatable { case moving, sent, returned, failed }

    enum Stage {
        case idle
        /// Approved with Face ID, coins crossing while the send is handed over.
        case flying
        /// Handed over: Home shows through and the last coin flies up to the pill.
        case leaving
        case home
    }

    private(set) var trip: Trip?
    private(set) var stage = Stage.idle
    private(set) var outcome = Outcome.moving
    private(set) var isAccepted = false
    private(set) var startedAt = Date.now
    private(set) var leavesAt: Date?
    /// When the coin in the pill began its spin.
    private(set) var spinsFrom = Date.now
    /// Where the pill's coin sits on screen, so the last coin knows where to land.
    @ObservationIgnored var pillCoin: CGRect = .zero

    @ObservationIgnored private var acceptedAt: Date?
    @ObservationIgnored private var wantsHome = false
    /// Sends whose end was already shown. A history read a moment too early must not bring them back as Sending.
    @ObservationIgnored private var finished: Set<String> = []

    /// Money that just arrived, for the banner on screens other than Home.
    struct Arrival: Equatable {
        let id: UUID
        let amount: TokenAmount
    }

    private(set) var arrival: Arrival?
    @ObservationIgnored private var ledger = ArrivalLedger()

    /// Nothing under the animation should ever be seen changing, so Home is put in place only once it is covered.
    static let coversAfter: TimeInterval = 0.4
    /// How long Home gets to settle before it shows through.
    private static let settles: TimeInterval = 0.3
    /// The pill says Sending for at least this long, or a bank that pays at once makes it flash by.
    static let showsSendingFor: TimeInterval = 1.4
    /// Older ones stay in the list: something a day late is not "on its way".
    static let adoptsWithin: TimeInterval = 24 * 3600

    var isCovering: Bool { stage == .flying || stage == .leaving }
    /// The pill is in place from the moment the send is taken, under the animation, so the last coin has somewhere to land.
    var isOnHome: Bool { trip != nil && isAccepted }

    // MARK: A send made now

    /// Face ID passed. Nothing has moved yet, so nothing here says it has.
    func begin(_ trip: Trip, animated: Bool = !UIAccessibility.isReduceMotionEnabled) {
        guard self.trip?.id != trip.id else { return }
        ledger.expectOwnMoney()
        self.trip = trip
        outcome = .moving
        isAccepted = false
        acceptedAt = nil
        leavesAt = nil
        wantsHome = false
        startedAt = .now
        spinsFrom = startedAt.addingTimeInterval(CoinDance.ready)
        stage = animated ? .flying : .idle
        if animated { Task { await fly(trip.id) } }
    }

    /// The animation's clock starts with its first frame, so a slow first draw never eats the opening.
    func opened(_ id: UUID) {
        guard trip?.id == id, stage == .flying, leavesAt == nil else { return }
        startedAt = .now
        spinsFrom = startedAt.addingTimeInterval(CoinDance.ready)
    }

    /// The send was refused: back to the screen it came from, which says why.
    func cancel(_ id: UUID) {
        guard trip?.id == id else { return }
        clear()
    }

    /// The send was taken. Returns once the screen underneath can change unseen.
    func accept(_ id: UUID) async {
        guard trip?.id == id, !isAccepted else { return }
        if stage == .flying {
            let covered = Self.coversAfter - Date.now.timeIntervalSince(startedAt)
            if covered > 0 { try? await Task.sleep(for: .seconds(covered)) }
            guard trip?.id == id else { return }
        } else {
            stage = .home
        }
        acceptedAt = .now
        isAccepted = true
    }

    /// A tap on the animation: straight to Home, as soon as the send has been taken.
    func skip() { wantsHome = true }

    private func fly(_ id: UUID) async {
        while trip?.id == id, stage == .flying {
            let now = Date.now
            if let acceptedAt, now.timeIntervalSince(acceptedAt) >= Self.settles {
                if wantsHome {
                    stage = .home
                    return
                }
                if now.timeIntervalSince(startedAt) >= CoinDance.ready {
                    leavesAt = now
                    stage = .leaving
                    try? await Task.sleep(for: .seconds(CoinDance.leaving))
                    if trip?.id == id { stage = .home }
                    return
                }
            }
            try? await Task.sleep(for: .milliseconds(16))
        }
    }

    /// Watches a cash-out until the bank is paid or the money comes back.
    func follow(_ flow: PayFlow, trip id: UUID) {
        Task {
            await flow.track()
            switch flow.payout?.state {
            case .settled: await finish(id, .sent)
            case .refunded: await finish(id, .returned)
            case .expired, .failed, .refused: await finish(id, .failed)
            // The bank hasn't confirmed: it is still on its way until it does.
            default: break
            }
        }
    }

    func finish(_ id: UUID, _ outcome: Outcome) async {
        while trip?.id == id, stage != .home { try? await Task.sleep(for: .milliseconds(50)) }
        guard trip?.id == id else { return }
        try? await Task.sleep(for: .seconds(Self.showsSendingFor))
        guard trip?.id == id, self.outcome == .moving else { return }
        key.map { _ = finished.insert($0) }
        self.outcome = outcome
    }

    /// We stopped hearing about it: Activity has the answer, the pill doesn't guess.
    func lose(_ id: UUID) {
        guard trip?.id == id else { return }
        clear()
    }

    /// Read, or its few seconds are up.
    func dismiss() {
        key.map { _ = finished.insert($0) }
        clear()
    }

    /// Signing out: the next account must not see this one's money.
    func forget() {
        clear()
        finished = []
        arrival = nil
        ledger = ArrivalLedger()
    }

    /// The outcome stays as it was, so the pill doesn't flash back to Sending as it leaves.
    private func clear() {
        trip = nil
        stage = .idle
        isAccepted = false
        acceptedAt = nil
        leavesAt = nil
    }

    // MARK: What Activity knows

    /// The same send's id in Activity.
    private var key: String? {
        switch trip?.source {
        case .bank(let flow): flow.payout?.payoutId
        case .wallet(let model): model.sendId
        case .line(let line): Self.key(line)
        case .balance, nil: nil
        }
    }

    private static func key(_ line: ActivityLine) -> String {
        line.payoutId ?? (line.id.hasPrefix("act_") ? String(line.id.dropFirst(4)) : line.id)
    }

    /// True for the line the pill is already showing, so Home doesn't show it twice.
    func shows(_ line: ActivityLine) -> Bool { trip != nil && key == Self.key(line) }

    /// Picks up a send still moving when the app opens again, and follows it to its end.
    func sync(_ lines: [ActivityLine], now: Date = .now) {
        if let trip {
            guard case .line = trip.source, let line = lines.first(where: shows) else { return }
            if trip.isIncoming { return land(trip, line, now: now) }
            let ended: Outcome? = switch line.outcome {
            case .moving: nil
            case .done: .sent
            case .refunded: .returned
            case .refused, .failed: .failed
            }
            if let ended, outcome == .moving { Task { await finish(trip.id, ended) } }
            return
        }
        guard let line = lines.first(where: {
            $0.outcome == .moving && ["Cash out", "Sent"].contains($0.category)
                && now.timeIntervalSince($0.date) < Self.adoptsWithin && !finished.contains(Self.key($0))
        }) else { return receive(lines, now: now) }
        trip = Trip(line)
        outcome = .moving
        isAccepted = true
        spinsFrom = now
        stage = .home
    }

    // MARK: Money coming in

    /// Something is listed as received and the balance hasn't shown it yet, so it is worth checking often.
    var isExpecting: Bool { trip?.isIncoming == true && outcome == .moving || ledger.isWaiting }

    /// True once the pill has told this line's story, so it isn't shown as on its way again by a late history.
    func hasEnded(_ line: ActivityLine) -> Bool { finished.contains(Self.key(line)) }

    /// A balance the server just gave. Says whether it went up.
    @discardableResult
    func read(balance: TokenAmount, now: Date = .now) -> Bool { ledger.read(balance.baseUnits, now: now) }

    /// The balance is about to be read from somewhere else, so the next one is not a rise or a fall.
    func startBalanceOver() { ledger.startOver() }

    /// The person is moving their own money, such as out of Earn. A rise soon after is theirs, not money received.
    func expectOwnMoney() { ledger.expectOwnMoney() }

    /// What Activity already listed as finished is old news: only what finishes after this is announced.
    func remember(_ lines: [ActivityLine]) { ledger.start(with: lines.filter { $0.outcome != .moving }.map(Self.key)) }

    private func receive(_ lines: [ActivityLine], now: Date) {
        guard ledger.hasStarted else { return }
        // A refund is the person's own money coming back, and the send already says so.
        let refunds = lines.filter { !$0.isIncoming && $0.outcome == .refunded }.map(Self.key)
        ledger.absorb(refunds, now: now)
        let coming = lines.filter {
            $0.isIncoming && now.timeIntervalSince($0.date) < Self.adoptsWithin && !finished.contains(Self.key($0))
        }
        if let line = coming.first(where: { $0.outcome == .moving }) {
            let trip = MoneyInFlight.Trip(line)
            show(trip, .moving, now: now)
            return land(trip, line, now: now)
        }
        for line in coming where line.outcome == .done && ledger.isNews(Self.key(line)) {
            guard ledger.take(line.usd?.baseUnits ?? 0, for: Self.key(line), now: now) else { continue }
            let trip = MoneyInFlight.Trip(line)
            finished.insert(Self.key(line))
            show(trip, .sent, now: now)
            arrival = line.usd.map { Arrival(id: trip.id, amount: $0) }
            return
        }
    }

    /// Received is said only when the balance has gone up by the money, never on the list's word alone.
    private func land(_ trip: Trip, _ line: ActivityLine, now: Date) {
        let key = Self.key(line)
        guard outcome == .moving, !finished.contains(key) else { return }
        let expected = line.usd?.baseUnits ?? 0
        switch line.outcome {
        case .moving:
            guard let landed = ledger.takeEarly(expected, for: key) else { return }
            received(trip, TokenAmount(baseUnits: landed), key)
        case .done:
            if ledger.take(expected, for: key, now: now) {
                received(trip, TokenAmount(baseUnits: expected), key)
            } else if !ledger.isNews(key) {
                // The balance never showed a rise of its own. Recent has the money; the pill doesn't guess.
                dismiss()
            }
        case .refunded, .refused, .failed:
            Task { await finish(trip.id, .failed) }
        }
    }

    private func received(_ trip: Trip, _ amount: TokenAmount, _ key: String) {
        finished.insert(key)
        self.trip?.amount = "$" + Money.dollars(amount)
        Task {
            await finish(trip.id, .sent)
            if self.trip?.id == trip.id { arrival = Arrival(id: trip.id, amount: amount) }
        }
    }

    /// Dollars that came with no row of their own. Called once the history and a second balance agree.
    func receiveUnlisted(_ lines: [ActivityLine], now: Date = .now) {
        guard trip == nil, !lines.contains(where: { $0.outcome == .moving }), let units = ledger.takeUnlisted(now: now) else { return }
        let amount = TokenAmount(baseUnits: units)
        let trip = Trip(
            to: "", dollars: 0, arriving: 0, symbol: "$", decimals: 2, coin: .cash("$"), place: nil, source: .balance,
            amount: "$" + Money.dollars(amount), isIncoming: true
        )
        show(trip, .sent, now: now)
        arrival = Arrival(id: trip.id, amount: amount)
    }

    private func show(_ trip: Trip, _ outcome: Outcome, now: Date) {
        self.trip = trip
        self.outcome = outcome
        isAccepted = true
        spinsFrom = now
        stage = .home
    }
}

extension MoneyInFlight.Trip {
    /// A cash-out that has been quoted.
    @MainActor
    init?(_ flow: PayFlow) {
        guard let quote = flow.quote, let account = flow.verified else { return nil }
        let holder = Self.readable(account.accountName)
        self.init(
            to: holder, dollars: Double(quote.amount.baseUnits) / 1_000_000, arriving: Double(quote.receive),
            symbol: quote.currency.symbol, decimals: 0, coin: .cash(quote.currency.symbol),
            place: .init(
                name: account.institution, image: account.logoKey.map { "Bank-\($0)" }, holder: holder,
                detail: "•••• " + account.number.suffix(4), flag: (account.country ?? .ng).flag
            ),
            source: .bank(flow), amount: Money.local(quote.receive, quote.currency)
        )
    }

    /// Dollars to a wallet: they stay dollars, in whichever stablecoin that network uses.
    @MainActor
    init?(_ model: WalletSendModel) {
        guard let amount = model.amount else { return nil }
        let dollars = Double(amount.baseUnits) / 1_000_000
        let name = model.walletName
        self.init(
            to: name ?? model.shortAddress, dollars: dollars, arriving: model.receives.flatMap(Double.init) ?? dollars,
            symbol: "$", decimals: 2, coin: .token(model.chain.token.uppercased()),
            place: .init(name: model.chain.name, image: model.chain.image, holder: name ?? "Wallet", detail: model.shortAddress),
            source: .wallet(model), amount: "$\(Money.dollars(amount))"
        )
    }

    init(_ line: ActivityLine) {
        if line.isIncoming, let usd = line.usd {
            let fromBank = if case .nigerianBank = line.badge { true } else { false }
            self.init(
                to: line.title, dollars: 0, arriving: 0, symbol: "$", decimals: 2, coin: .cash(fromBank ? "₦" : "$"), place: nil,
                source: .line(line), amount: "$" + Money.dollars(usd), isIncoming: true
            )
            return
        }
        let amount = line.amount.trimmingCharacters(in: CharacterSet(charactersIn: "+-"))
        let symbol = String(amount.prefix { !$0.isNumber })
        self.init(
            to: line.title, dollars: 0, arriving: 0, symbol: symbol, decimals: 0,
            coin: symbol.isEmpty || symbol == "$" ? .cash("$") : .cash(symbol), place: nil, source: .line(line), amount: amount,
            isIncoming: line.isIncoming
        )
    }

    /// Banks send names in capitals; on a card they read as a name.
    private static func readable(_ name: String) -> String {
        name == name.uppercased() ? name.capitalized : name
    }
}
