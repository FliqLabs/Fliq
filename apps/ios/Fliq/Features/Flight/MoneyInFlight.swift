import Foundation
import Observation
import UIKit

/// Money the person just sent, from the moment Face ID passes until it lands: the coins crossing over, then the pill at
/// the top of Home that says Sending and, once it's really there, Sent. It lives above every screen, so leaving one
/// never stops it.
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
        let amount: String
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
        case nil: nil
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
        }) else { return }
        trip = Trip(line)
        outcome = .moving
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
        let amount = line.amount.trimmingCharacters(in: CharacterSet(charactersIn: "+-"))
        let symbol = String(amount.prefix { !$0.isNumber })
        self.init(
            to: line.title, dollars: 0, arriving: 0, symbol: symbol, decimals: 0,
            coin: symbol.isEmpty || symbol == "$" ? .cash("$") : .cash(symbol), place: nil, source: .line(line), amount: amount
        )
    }

    /// Banks send names in capitals; on a card they read as a name.
    private static func readable(_ name: String) -> String {
        name == name.uppercased() ? name.capitalized : name
    }
}
