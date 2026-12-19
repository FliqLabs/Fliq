import SwiftUI

/// A small moving picture made of coins. It picks up where it stopped when it is shown again, and holds still on
/// `still` seconds for anyone who asked for less motion.
struct CoinScene: View {
    var isRunning = true
    var still: Double = 3
    let draw: (GraphicsContext, CGSize, Double) -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var clock = Clock()

    var body: some View {
        TimelineView(.animation(paused: !isRunning || reduceMotion)) { timeline in
            let seconds = reduceMotion ? still : clock.seconds(at: timeline.date)
            Canvas { context, size in draw(context, size, seconds) }
        }
        .accessibilityHidden(true)
        .allowsHitTesting(false)
    }

    /// Counts only the time the scene was drawn. A gap between two frames means it was out of sight, so it doesn't count.
    private final class Clock {
        private var played = 0.0
        private var last: Date?

        func seconds(at date: Date) -> Double {
            if let last { played += min(max(0, date.timeIntervalSince(last)), 0.1) }
            last = date
            return played
        }
    }
}

/// Coins rolling from one place to another, one after the other. Halfway, each hops and lands as the other money.
struct CoinCrossing {
    static let every = 1.3
    static let takes = 3.4

    let from: CoinFace
    let to: CoinFace
    let radius: CGFloat
    let start: CGPoint
    let end: CGPoint
    /// Coins fade in where nothing hides the place they come from.
    var fadesIn = false
    /// How far along a coin is when it starts to turn over.
    var turnsAt = 0.38

    func coins(at t: Double) -> [Coin] {
        guard t >= 0 else { return [] }
        let newest = Int(t / Self.every)
        let oldest = max(0, Int(((t - Self.takes) / Self.every).rounded(.up)))
        guard oldest <= newest else { return [] }
        return (oldest...newest).map { coin(at: (t - Double($0) * Self.every) / Self.takes) }
    }

    private func coin(at p: Double) -> Coin {
        let x = CoinDance.mix(start.x, end.x, p)
        let flip = min(max((p - turnsAt) / 0.24, 0), 1)
        let hop = CGFloat(sin(flip * .pi)) * radius * 1.1
        var coin = Coin(
            center: CGPoint(x: x, y: CoinDance.mix(start.y, end.y, p) - hop), radius: radius,
            front: from, back: to, thickness: Coin.thickness(for: radius)
        )
        coin.turn = Double((x - start.x) / radius)
        coin.yaw = .pi * CoinDance.smooth(flip)
        // Never quite face on, so its edge is always there to read it as solid.
        coin.pitch = 0.16
        if fadesIn { coin.opacity = min(1, p / 0.12) }
        return coin
    }

    /// How many coins have reached the end, and how long ago the last one did.
    static func arrived(at t: Double) -> (count: Int, ago: Double) {
        guard t >= takes else { return (0, .infinity) }
        let since = t - takes
        return (Int(since / every) + 1, since.truncatingRemainder(dividingBy: every))
    }
}

/// Coins that drop in, bounce once or twice and come to rest in a heap, then fall away to make room for the next lot.
struct CoinHeap {
    static let lasts = 6.2
    private static let leaves = 5.3
    private static let faces: [CoinFace] = [.token("USDC"), .cash("₦"), .token("USDT"), .token("USDC"), .cash("₦")]
    private static let tilts = [-0.25, 0.14, 0.3, 0.1, -0.2]

    let size: CGSize
    let radius: CGFloat

    func coins(at t: Double) -> [Coin] {
        let t = t.truncatingRemainder(dividingBy: Self.lasts)
        let floor = size.height - radius - 13
        let middle = size.width - radius * 3.3 - 13
        let rests = [
            CGPoint(x: middle - radius * 2.06, y: floor), CGPoint(x: middle, y: floor), CGPoint(x: middle + radius * 2.06, y: floor),
            CGPoint(x: middle - radius * 1.03, y: floor - radius * 1.8), CGPoint(x: middle + radius * 1.03, y: floor - radius * 1.8),
        ]
        return rests.indices.compactMap { index in
            let age = t - 0.15 - Double(index) * 0.24
            guard age > 0 else { return nil }
            let rest = rests[index]
            let high = Double(rest.y + radius * 1.4)
            let gone = max(0, t - Self.leaves - Double(index) * 0.06)
            let y = Double(rest.y) - Self.height(age, from: high) + gone * gone * 900
            var coin = Coin(
                center: CGPoint(x: rest.x, y: y), radius: radius, pitch: 0.16, front: Self.faces[index],
                thickness: Coin.thickness(for: radius)
            )
            coin.turn = Self.tilts[index] + (index.isMultiple(of: 2) ? 1 : -1) * 2.2 * exp(-age * 4.2)
            return coin
        }
    }

    /// How far above its resting place a dropped coin is: one fall, then two bounces that each keep a little less.
    static func height(_ age: Double, from high: Double) -> Double {
        let fall = 0.4
        if age < fall { return high * (1 - (age / fall) * (age / fall)) }
        var left = age - fall, keep = 0.34
        for _ in 0..<2 {
            let half = fall * keep
            if left < half * 2 {
                let q = left / half - 1
                return high * keep * keep * (1 - q * q)
            }
            left -= half * 2
            keep *= 0.34
        }
        return 0
    }
}

/// Three stacks, each taller than the one before, built coin by coin. The last coin stands up and turns.
struct CoinStacks {
    static let lasts = 7.4
    private static let heights = [2, 5, 8]
    private static let every = 0.16
    private static let falls = 0.3
    private static let leaves = 6.7
    private static let built = 0.2 + Double(heights.reduce(0, +)) * every + falls

    let size: CGSize
    let radius: CGFloat
    var floor: CGFloat?

    func coins(at t: Double) -> [Coin] {
        let t = t.truncatingRemainder(dividingBy: Self.lasts)
        let step = Coin.step(for: radius)
        let floor = floor ?? size.height - radius * 0.55 - 15
        var coins: [Coin] = [], order = 0
        for (column, height) in Self.heights.enumerated() {
            let x = size.width - radius * 1.25 - 8 - CGFloat(Self.heights.count - 1 - column) * radius * 2.14
            for level in 0..<height {
                let q = (t - 0.2 - Double(order) * Self.every) / Self.falls
                order += 1
                guard q > 0 else { continue }
                let drop = q < 1 ? CGFloat(1 - q * q) * radius * 2 : 0
                let gone = CoinDance.smooth((t - Self.leaves) / 0.5)
                var coin = Coin(
                    center: CGPoint(x: x, y: floor - CGFloat(level) * step - drop), radius: radius, pitch: Coin.lying,
                    front: .token("USDC"), thickness: Coin.thickness(for: radius)
                )
                coin.opacity = min(1, q * 2) * (1 - gone)
                if order == Self.heights.reduce(0, +) {
                    let tip = CoinDance.smooth((t - Self.built) / 0.45)
                    coin.pitch = CoinDance.mix(Coin.lying, 0.12, tip)
                    coin.center.y -= CGFloat(tip) * radius * 0.75
                    coin.yaw = t > Self.built ? Coin.spin(t - Self.built) : 0
                    coin.back = .token("USDC")
                }
                coins.append(coin)
            }
        }
        return coins
    }
}

/// One stack moving over to another, coin by coin.
struct CoinMove {
    static let lasts = 5.6
    private static let count = 5
    private static let every = 0.42
    private static let takes = 0.62
    private static let leaves = 5.0

    let size: CGSize
    let radius: CGFloat

    func coins(at t: Double) -> [Coin] {
        let t = t.truncatingRemainder(dividingBy: Self.lasts)
        let step = Coin.step(for: radius)
        let floor = size.height * 0.5 + radius * 0.8
        let right = size.width - radius * 1.25 - 10, left = right - radius * 3.1
        let shown = min(1, t / 0.3) * (1 - CoinDance.smooth((t - Self.leaves) / 0.45))
        var still: [Coin] = [], air: [Coin] = []
        for coin in 0..<Self.count {
            // The top coin goes first and ends up at the bottom.
            let from = CGPoint(x: left, y: floor - CGFloat(Self.count - 1 - coin) * step)
            let to = CGPoint(x: right, y: floor - CGFloat(coin) * step)
            let q = min(max((t - 0.7 - Double(coin) * Self.every) / Self.takes, 0), 1)
            var made = Coin(
                center: CGPoint(
                    x: CoinDance.mix(from.x, to.x, CoinDance.smooth(q)),
                    y: CoinDance.mix(from.y, to.y, q) - CGFloat(4 * q * (1 - q)) * radius * 1.7
                ),
                radius: radius, pitch: CoinDance.mix(Coin.lying, 0.75, sin(q * .pi)), front: .token("USDC"),
                thickness: Coin.thickness(for: radius), opacity: shown
            )
            made.roll = 0.14 * sin(q * 2 * .pi)
            if q > 0, q < 1 { air.append(made) } else if q == 0 { still.insert(made, at: 0) } else { still.append(made) }
        }
        return still + air
    }
}

/// One coin rolling in from the left, turning over where it stops, and rolling on.
struct CoinStroll {
    static let lasts = 6.0

    let size: CGSize
    let radius: CGFloat
    let floor: CGFloat

    func coin(at t: Double) -> Coin {
        let t = t.truncatingRemainder(dividingBy: Self.lasts)
        let middle = Double(size.width / 2), off = middle + Double(radius) * 1.5
        let comes = min(t / 1.9, 1), goes = min(max((t - 4.1) / 1.9, 0), 1)
        // Slows to a stop, rocks back a little, and later pulls away.
        let rock = comes >= 1 && goes == 0 ? 5 * sin((t - 1.9) * 5.5) * exp(-(t - 1.9) * 2.6) : 0
        let x = middle - off * pow(1 - comes, 2) + off * goes * goes + rock
        let flip = min(max((t - 2.75) / 0.75, 0), 1)
        var coin = Coin(
            center: CGPoint(x: x, y: Double(floor - radius) - sin(flip * .pi) * Double(radius) * 0.9), radius: radius, pitch: 0.16,
            front: .token("USDC"), back: .cash("₦"), thickness: Coin.thickness(for: radius)
        )
        coin.turn = (x - middle) / Double(radius)
        coin.yaw = .pi * CoinDance.smooth(flip)
        return coin
    }
}
