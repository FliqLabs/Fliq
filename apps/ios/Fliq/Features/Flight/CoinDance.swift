import SwiftUI

/// Where every coin is at each moment of the send animation, after the card top-up Frank sent on 17 Dec 2026: one coin
/// lifts off and becomes a stack, the stack crosses over coin by coin and changes currency on the way, then drops into
/// the bank. Times are seconds from the moment Face ID passed.
struct CoinDance {
    static let count = 6

    private static let grows = 0.42
    private static let hops = 0.98
    private static let hopEvery = 0.3
    private static let hopFor = 0.72
    static let gathers = hops + Double(count - 1) * hopEvery + hopFor + 0.08
    private static let gatherFor = 0.46
    static let drops = gathers + gatherFor + 0.12
    private static let dropEvery = 0.115
    private static let dropFor = 0.4
    /// From here only the last coin is left, spinning, and Home can show as soon as the send has been taken.
    static let ready = drops + Double(count - 1) * dropEvery + 0.22
    /// The flight of the last coin into the pill.
    static let leaving = 0.86

    let size: CGSize
    /// The bottom of the safe area: the first coin lifts off where the slide ended.
    var bottom: CGFloat = 34

    var radius: CGFloat { min(size.width * 0.088, 38) }
    private var offset: CGFloat { radius * 1.95 }
    private var step: CGFloat { Coin.step(for: radius) }
    var left: CGPoint { CGPoint(x: size.width / 2 - offset, y: size.height * 0.5) }
    var right: CGPoint { CGPoint(x: size.width / 2 + offset, y: size.height * 0.5) }
    private var slide: CGPoint { CGPoint(x: size.width - 46, y: size.height - bottom - 42) }

    var card: CGRect {
        let width = min(size.width * 0.73, 330)
        return CGRect(x: (size.width - width) / 2, y: size.height * 0.42, width: width, height: width * 0.6)
    }

    /// The stack over the card, and where the last coin waits.
    var over: CGPoint { CGPoint(x: size.width / 2, y: card.minY - radius * 1.75) }

    // MARK: What has happened so far

    static func hopStart(_ coin: Int) -> Double { hops + Double(coin) * hopEvery }
    static func lifted(at t: Double) -> Int { (0..<count).count { t >= hopStart($0) } }
    static func landed(at t: Double) -> Int { (0..<count).count { t >= hopStart($0) + hopFor } }
    /// When each coin goes into the card.
    static func dropped(at t: Double) -> Int { (0..<count - 1).count { t >= drops + Double($0) * dropEvery + dropFor * 0.8 } }

    static func gathered(at t: Double) -> Double { smooth((t - gathers) / gatherFor) }

    /// The card gives a little under each coin that drops in.
    static func nudge(at t: Double) -> CGFloat {
        (0..<count - 1).reduce(0) { sum, coin in
            let age = t - (drops + Double(coin) * dropEvery + dropFor * 0.8)
            return age > 0 && age < 0.5 ? sum + CGFloat(sin(age * 2 * .pi / 0.34) * exp(-age * 9)) * 4 : sum
        }
    }

    // MARK: Coins

    /// Back to front. `to` is what the coins become.
    func coins(at t: Double, from: CoinFace, to: CoinFace) -> [Coin] {
        guard t >= 0 else { return [] }
        return standing(at: t, from: from) + (t < Self.drops ? crossing(at: t, from: from, to: to) : dropping(at: t, from: from, to: to))
    }

    /// The stack on the left: the first coin flies in from the slide, then the stack grows up under it.
    private func standing(at t: Double, from: CoinFace) -> [Coin] {
        let arrive = Self.smooth(t / Self.grows)
        let grown = 1 + Double(Self.count - 1) * Self.smooth((t - Self.grows) / 0.42)
        let remaining = Self.count - Self.lifted(at: t)
        guard remaining > 0 else { return [] }
        if t < Self.grows {
            let up = sin(arrive * .pi / 2)
            let at = CGPoint(x: Self.mix(slide.x, left.x, arrive), y: Self.mix(slide.y, left.y, up))
            return [lying(at, from, pitch: Self.mix(0, Coin.lying, arrive), scale: Self.mix(0.7, 1, arrive), opacity: min(t / 0.12, 1))]
        }
        let top = min(grown - 1, Double(remaining - 1))
        return (0...Int(top.rounded(.up))).map { level in
            lying(CGPoint(x: left.x, y: left.y - CGFloat(min(Double(level), top)) * step), from)
        }
    }

    private func crossing(at t: Double, from: CoinFace, to: CoinFace) -> [Coin] {
        let gather = Self.smooth((t - Self.gathers) / Self.gatherFor)
        var stack: [Coin] = [], air: [Coin] = []
        for coin in 0..<Self.count {
            let q = (t - Self.hopStart(coin)) / Self.hopFor
            guard q >= 0 else { continue }
            if q >= 1 {
                let since = t - Self.hopStart(coin) - Self.hopFor
                let settle = since < 0.3 ? CGFloat(sin(since * .pi / 0.15) * exp(-since * 14)) * 2.5 : 0
                let home = CGPoint(x: Self.mix(right.x, over.x, gather), y: Self.mix(right.y, over.y, gather))
                stack.append(lying(CGPoint(x: home.x, y: home.y - CGFloat(coin) * step + settle), to))
            } else {
                air.append(hopping(coin, q, from: from, to: to))
            }
        }
        return stack + air
    }

    /// Up off the left stack, over, edge on at the top, and down on the right as the other money.
    private func hopping(_ coin: Int, _ q: Double, from: CoinFace, to: CoinFace) -> Coin {
        let start = CGPoint(x: left.x, y: left.y - CGFloat(Self.count - 1 - coin) * step)
        let end = CGPoint(x: right.x, y: right.y - CGFloat(coin) * step)
        let along = Self.mix(q, Self.smooth(q), 0.75)
        // Every coin clears the same height, whichever level it left from.
        let peak = min(start.y, end.y) - radius * 1.9
        let ground = Self.mix(start.y, end.y, q)
        let middle = (start.y + end.y) / 2
        let y = ground - (middle - peak) * CGFloat(4 * q * (1 - q))
        // The face opens toward the viewer, closes to an edge at the top, and opens again.
        let away = abs(2 * q - 1)
        let open = away < 0.42 ? 0.8 * sin(away / 0.42 * .pi / 2) : Self.mix(0.8, 0.55, Self.smooth((away - 0.42) / 0.58))
        var made = lying(CGPoint(x: Self.mix(start.x, end.x, along), y: y), q < 0.5 ? from : to, pitch: acos(min(max(open, 0), 1)), scale: 1 + 0.1 * sin(q * .pi))
        made.roll = 0.15 * sin(q * 2 * .pi) * (coin.isMultiple(of: 2) ? 1 : -1)
        // A coin seen edge on would look like a puck: it thins out there.
        made.thickness *= 0.4 + 0.6 * min(open / 0.55, 1)
        return made
    }

    /// The bottom coin of the stack turns to face the viewer and falls in behind the card, again and again, until one is
    /// left. That one tips up and spins.
    private func dropping(at t: Double, from: CoinFace, to: CoinFace) -> [Coin] {
        var falling: [Coin] = [], stack: [Coin] = []
        for coin in 0..<Self.count {
            let below = (0..<coin).reduce(0.0) { $0 + Self.smooth((t - Self.drops - Double($1) * Self.dropEvery - 0.03) / 0.15) }
            let rest = CGPoint(x: over.x, y: over.y - CGFloat(Double(coin) - below) * step)
            let q = (t - Self.drops - Double(coin) * Self.dropEvery) / Self.dropFor
            if coin == Self.count - 1 {
                stack.append(last(at: t, rest, from: from, to: to))
            } else if q <= 0 {
                stack.append(lying(rest, to))
            } else if q < 1 {
                let fall = card.minY + radius * 1.3 - rest.y
                var made = lying(CGPoint(x: rest.x, y: rest.y + fall * CGFloat(q * q * 0.75 + q * 0.25)), to, pitch: Self.mix(Coin.lying, 0.1, Self.smooth(q / 0.55)))
                made.roll = 0.12 * sin(q * .pi) * (coin.isMultiple(of: 2) ? 1 : -1)
                falling.append(made)
            }
        }
        return falling.reversed() + stack
    }

    private func last(at t: Double, _ at: CGPoint, from: CoinFace, to: CoinFace) -> Coin {
        let tip = Self.smooth((t - Self.ready + 0.2) / 0.4)
        var made = lying(at, to, pitch: Self.mix(Coin.lying, 0.12, tip))
        made.back = from
        made.yaw = t > Self.ready ? Coin.spin(t - Self.ready) : 0
        return made
    }

    /// The last coin on its way up to the pill: `q` from 0 to 1 over `leaving`.
    func leaving(_ q: Double, spinning seconds: Double, to pill: CGRect, from: CoinFace, to: CoinFace) -> Coin {
        let go = Self.smooth((q - 0.08) / 0.92)
        let x = Self.mix(over.x, pill.midX, go * go)
        let y = Self.mix(over.y, pill.midY, go)
        var made = lying(CGPoint(x: x, y: y), to, pitch: 0.12 * (1 - go), scale: Self.mix(1, Double(pill.width / 2 / radius), go))
        made.back = from
        made.yaw = Coin.spin(seconds)
        return made
    }

    private func lying(_ at: CGPoint, _ face: CoinFace, pitch: Double = Coin.lying, scale: Double = 1, opacity: Double = 1) -> Coin {
        let radius = radius * CGFloat(scale)
        return Coin(center: at, radius: radius, pitch: pitch, front: face, thickness: Coin.thickness(for: radius), opacity: opacity)
    }

    static func smooth(_ x: Double) -> Double {
        let x = min(max(x, 0), 1)
        return x * x * (3 - 2 * x)
    }

    static func mix(_ a: Double, _ b: Double, _ t: Double) -> Double { a + (b - a) * t }
}
