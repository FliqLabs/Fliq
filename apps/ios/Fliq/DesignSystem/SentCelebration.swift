import SwiftUI

/// The moment money lands: the coin with where it went as its badge, a burst of specks, the amount counting up to its
/// value, then the details sharpening in from a blur. After the reference Frank sent on 17 Dec 2026.
struct SentCelebration<Details: View>: View {
    /// What the coin is wearing: a country flag for a bank, a network logo for a wallet.
    enum Badge {
        case flag(String)
        case image(String)
        case none
    }

    let symbol: String
    let amount: Double
    var decimals = 2
    var badge: Badge = .none
    var caption: String?
    /// False when the receipt is opened again later, from Activity: it shows, it doesn't celebrate.
    var animated = true
    @ViewBuilder var details: () -> Details

    @State private var shown: Double = 0
    @State private var burstAt: Date?
    @State private var coinIn = false
    @State private var revealed = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(spacing: 14) {
            ZStack {
                if let burstAt, !reduceMotion { Burst(start: burstAt).frame(width: 360, height: 300).allowsHitTesting(false) }
                coin
                    .scaleEffect(coinIn ? 1 : 0.4)
                    .opacity(coinIn ? 1 : 0)
            }
            .frame(height: 120)

            Text(symbol + Money.grouped(shown, decimals: decimals))
                .font(.system(size: 40, weight: .bold).monospacedDigit())
                .tracking(-1)
                .contentTransition(.numericText(value: shown))
                .accessibilityLabel(symbol + Money.grouped(amount, decimals: decimals))
            if let caption {
                Text(caption)
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.textSecondary)
                    .multilineTextAlignment(.center)
                    .opacity(revealed ? 1 : 0)
            }
            details()
                .blur(radius: revealed ? 0 : 14)
                .opacity(revealed ? 1 : 0)
                .scaleEffect(revealed ? 1 : 0.96)
        }
        .sensoryFeedback(.success, trigger: coinIn) { _, now in now }
        .task { await play() }
    }

    private var coin: some View {
        TokenLogo(token: "USDC", size: 72)
            .overlay(alignment: .bottomTrailing) {
                Group {
                    switch badge {
                    case .flag(let flag):
                        Text(flag).font(.system(size: 34)).frame(width: 28, height: 28).clipShape(Circle())
                    case .image(let name):
                        Image(name).resizable().frame(width: 28, height: 28).clipShape(Circle())
                    case .none:
                        Image(systemName: "checkmark").font(.system(size: 13, weight: .heavy)).foregroundStyle(.black)
                            .frame(width: 28, height: 28).background(Theme.confirmed, in: Circle())
                    }
                }
                .overlay(Circle().strokeBorder(Theme.base, lineWidth: 3))
                .offset(x: 6, y: 6)
            }
    }

    private func play() async {
        guard animated, !reduceMotion else {
            coinIn = true; shown = amount; revealed = true
            return
        }
        withAnimation(.spring(duration: 0.5, bounce: 0.45)) { coinIn = true }
        burstAt = .now
        // The digits roll up through a few values on the way, like an odometer, then settle.
        let steps = 14
        for step in 1...steps {
            let eased = 1 - pow(1 - Double(step) / Double(steps), 3)
            withAnimation(.snappy(duration: 0.12)) { shown = amount * eased }
            try? await Task.sleep(for: .milliseconds(55))
        }
        withAnimation(.snappy(duration: 0.2)) { shown = amount }
        withAnimation(.smooth(duration: 0.55)) { revealed = true }
    }
}

/// Specks that fly out of the coin and fade, drawn in one Canvas so it stays smooth at 120 Hz.
private struct Burst: View {
    let start: Date
    private static let pieces: [Piece] = (0..<90).map { Piece(seed: $0) }

    var body: some View {
        TimelineView(.animation) { timeline in
            let t = timeline.date.timeIntervalSince(start)
            Canvas { context, size in
                let center = CGPoint(x: size.width / 2, y: size.height / 2)
                for piece in Self.pieces {
                    let life = t / piece.life
                    guard life < 1 else { continue }
                    // Fast out of the coin, slowing, with a little fall.
                    let travel = piece.speed * (1 - pow(1 - min(life, 1), 3))
                    let point = CGPoint(
                        x: center.x + cos(piece.angle) * travel,
                        y: center.y + sin(piece.angle) * travel + 40 * life * life
                    )
                    context.opacity = 1 - life
                    var shape = context
                    shape.translateBy(x: point.x, y: point.y)
                    shape.rotate(by: .radians(piece.spin * t))
                    let rect = CGRect(x: -piece.length / 2, y: -piece.width / 2, width: piece.length, height: piece.width)
                    shape.fill(Path(roundedRect: rect, cornerRadius: piece.width / 2), with: .color(piece.color))
                }
            }
        }
    }

    private struct Piece {
        let angle: Double
        let speed: Double
        let life: Double
        let spin: Double
        let length: Double
        let width: Double
        let color: Color

        init(seed: Int) {
            var generator = SeededRandom(seed: UInt64(seed + 1))
            angle = Double.random(in: 0..<(2 * .pi), using: &generator)
            speed = Double.random(in: 90...210, using: &generator)
            life = Double.random(in: 0.7...1.3, using: &generator)
            spin = Double.random(in: -8...8, using: &generator)
            let dash = Bool.random(using: &generator)
            length = dash ? Double.random(in: 7...13, using: &generator) : Double.random(in: 4...7, using: &generator)
            width = dash ? 3 : length
            let palette: [Color] = [Theme.textPrimary, Theme.confirmed, Color(hex: 0x2775CA), Color(hex: 0x8FB4FF), Color(hex: 0x32D74B)]
            color = palette[Int.random(in: 0..<palette.count, using: &generator)]
        }
    }
}

/// The same specks every time, so the burst looks designed rather than noisy.
struct SeededRandom: RandomNumberGenerator {
    var state: UInt64
    init(seed: UInt64) { state = seed &* 0x9E3779B97F4A7C15 }
    mutating func next() -> UInt64 {
        state &+= 0x9E3779B97F4A7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58476D1CE4E5B9
        z = (z ^ (z >> 27)) &* 0x94D049BB133111EB
        return z ^ (z >> 31)
    }
}
