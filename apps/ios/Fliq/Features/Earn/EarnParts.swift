import SwiftUI

// Small pieces of the Earn screen: the balance that ticks up as interest lands, the rate pill, and loading states.

/// The Earn balance, live: between loads it climbs by the second at today's rate, the way a savings ticker does.
struct EarnLiveBalance: View {
    let balance: TokenAmount
    let apy: Double
    /// When `balance` was read, so the climb starts from there.
    let since: Date
    var hidden = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        if hidden {
            Text(HomeView.hiddenAmount).font(.system(size: 52, weight: .semibold)).foregroundStyle(Theme.textPrimary)
        } else if balance > .zero, apy > 0, !reduceMotion {
            TimelineView(.periodic(from: since, by: 0.1)) { context in
                figure(value(at: context.date), fraction: fraction)
            }
        } else {
            figure(Double(balance.baseUnits) / Double(TokenAmount.base), fraction: 2)
        }
    }

    /// Enough decimals that the last one moves about once a second, so the balance is visibly growing.
    private var fraction: Int {
        let perSecond = Double(balance.baseUnits) / Double(TokenAmount.base) * apy / 31_536_000
        guard perSecond > 0 else { return 2 }
        return min(6, max(4, Int(ceil(-log10(perSecond)))))
    }

    private func value(at date: Date) -> Double {
        let start = Double(balance.baseUnits) / Double(TokenAmount.base)
        let years = max(0, date.timeIntervalSince(since)) / 31_536_000
        return start * pow(1 + apy, years)
    }

    /// Dollars and cents bright, the fractions of a cent quiet, rolling digit by digit.
    private func figure(_ value: Double, fraction: Int) -> some View {
        let text = Money.grouped(value, decimals: fraction)
        let cut = text.index(text.endIndex, offsetBy: -(fraction - 2))
        return (Text("$" + text[..<cut]).foregroundStyle(Theme.textPrimary)
            + Text(text[cut...]).foregroundStyle(Theme.textTertiary))
            .font(.system(size: 52, weight: .semibold))
            .tracking(-1.5)
            .monospacedDigit()
            .lineLimit(1)
            .minimumScaleFactor(0.5)
            .contentTransition(.numericText(value: value))
            .animation(.snappy(duration: 0.25), value: value)
    }
}

/// "8.38% APY" with three bars that breathe, so the rate reads as alive.
struct EarnRatePill: View {
    let apy: String
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        HStack(spacing: 6) {
            TimelineView(.animation(minimumInterval: 1 / 30, paused: reduceMotion)) { context in
                let t = context.date.timeIntervalSinceReferenceDate
                HStack(alignment: .bottom, spacing: 1.5) {
                    ForEach(0..<3, id: \.self) { i in
                        let base = [0.45, 0.7, 1.0][i]
                        let wave = reduceMotion ? 0 : 0.18 * sin(t * 3 + Double(i) * 0.9)
                        Capsule().frame(width: 2.5, height: 11 * max(0.3, min(1, base + wave)))
                    }
                }
                .frame(height: 11, alignment: .bottom)
            }
            Text("\(EarnRate.percent(apy)) APY").contentTransition(.numericText())
        }
        .font(.system(size: 13, weight: .semibold))
        .monospacedDigit()
        .foregroundStyle(Theme.confirmed)
        .padding(.horizontal, 12)
        .frame(height: 28)
        .background(Theme.confirmed.opacity(0.14), in: Capsule())
        .accessibilityElement(children: .combine)
    }
}

/// A soft light sweeping across a placeholder while the first figures load.
struct Shimmer: ViewModifier {
    @State private var phase: CGFloat = -1
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content
            .overlay {
                GeometryReader { geo in
                    LinearGradient(colors: [.clear, Color.white.opacity(0.09), .clear], startPoint: .leading, endPoint: .trailing)
                        .frame(width: geo.size.width * 0.6)
                        .offset(x: phase * geo.size.width * 1.3)
                }
                .mask(content)
                .allowsHitTesting(false)
            }
            .onAppear {
                guard !reduceMotion else { return }
                withAnimation(.linear(duration: 1.3).repeatForever(autoreverses: false)) { phase = 1.2 }
            }
    }
}

extension View {
    func shimmering() -> some View { modifier(Shimmer()) }

    /// Rises a little and fades in, one after another by `order`, once `shown` turns true.
    func earnRise(_ shown: Bool, order: Int) -> some View {
        opacity(shown ? 1 : 0)
            .offset(y: shown ? 0 : 14)
            .blur(radius: shown ? 0 : 6)
            .animation(.spring(response: 0.55, dampingFraction: 0.85).delay(Double(order) * 0.06), value: shown)
    }
}

/// A grey block in the shape of what is coming.
struct EarnPlaceholder: View {
    let width: CGFloat?
    let height: CGFloat
    var radius: CGFloat = 12

    var body: some View {
        RoundedRectangle(cornerRadius: radius, style: .continuous)
            .fill(Theme.surfaceRaised)
            .frame(width: width, height: height)
            .frame(maxWidth: width == nil ? .infinity : nil)
            .shimmering()
    }
}
