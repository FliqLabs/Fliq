import SwiftUI

/// Money on its way, out or in, at the top of Home where it can't be missed: a coin spinning between dollars and the other
/// money while it says Sending. When the money has really landed the coin turns to dust, a tick takes its place and it
/// says Sent. It stays until it has been seen.
struct FlightPill: View {
    let flight: MoneyInFlight
    let trip: MoneyInFlight.Trip
    var hidesAmount = false
    let onTap: () -> Void

    @State private var crumblesAt: Date?
    @State private var ticked = false
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    static let coin: CGFloat = 20
    private static let crumbles: TimeInterval = 0.75
    /// Long enough to read, and only while Home is open in front of the person.
    private static let staysFor: Duration = .seconds(6)

    private struct Moment: Equatable {
        let outcome: MoneyInFlight.Outcome
        let seen: Bool
    }

    var body: some View {
        button
            .sensoryFeedback(trigger: ticked) { _, now in now ? Self.feedback(flight.outcome) : nil }
            .task(id: flight.outcome) { await settle() }
            .task(id: Moment(outcome: flight.outcome, seen: scenePhase == .active)) { await leave() }
    }

    private static func feedback(_ outcome: MoneyInFlight.Outcome) -> SensoryFeedback? {
        switch outcome {
        case .moving: nil
        case .sent: .success
        case .returned, .failed: .warning
        }
    }

    /// The coin comes apart and the tick takes its place.
    private func settle() async {
        guard flight.outcome != .moving, !ticked else { return }
        if !reduceMotion {
            crumblesAt = .now
            try? await Task.sleep(for: .seconds(Self.crumbles - 0.15))
        }
        withAnimation(.spring(duration: 0.45, bounce: 0.45)) { ticked = true }
    }

    private func leave() async {
        guard flight.outcome == .sent, scenePhase == .active else { return }
        try? await Task.sleep(for: Self.staysFor)
        if !Task.isCancelled { flight.dismiss() }
    }

    private var button: some View {
        Button(action: onTap) {
            HStack(spacing: 9) {
                mark.frame(width: 28, height: 28)
                Text(title)
                    .font(.system(size: 15, weight: .semibold).monospacedDigit())
                    .foregroundStyle(Theme.textPrimary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.75)
                    .contentTransition(.opacity)
                    .id(title)
                    .transition(.blurReplace)
            }
            .padding(.leading, 7)
            .padding(.trailing, 15)
            .frame(height: 42)
            .fliqGlass(Capsule(), interactive: true)
            .contentShape(Capsule())
        }
        .buttonStyle(.pressable(scale: 0.96))
        .animation(.snappy(duration: 0.4), value: title)
        .accessibilityLabel(title)
        .accessibilityHint("Shows the details")
        .accessibilityIdentifier("home.flight")
    }

    private var title: String {
        let verb = trip.isIncoming ? ("Receiving", "Received") : ("Sending", "Sent")
        return switch flight.outcome {
        case .moving: hidesAmount ? verb.0 : "\(verb.0) \(trip.amount)"
        case .sent: hidesAmount ? verb.1 : "\(verb.1) \(trip.amount)"
        case .returned: "Sent back to you"
        case .failed: trip.isIncoming ? "Didn't arrive" : "Didn't go through"
        }
    }

    private var mark: some View {
        ZStack {
            if flight.outcome == .moving {
                TimelineView(.animation(paused: reduceMotion)) { context in
                    let seconds = reduceMotion ? 0 : context.date.timeIntervalSince(flight.spinsFrom)
                    ZStack {
                        Circle().stroke(Color.white.opacity(0.14), lineWidth: 1.6)
                        Circle()
                            .trim(from: 0, to: 0.3)
                            .stroke(Color.white.opacity(0.9), style: StrokeStyle(lineWidth: 1.6, lineCap: .round))
                            .rotationEffect(.degrees(seconds / 1.3 * 360))
                        if flight.stage == .home { spinning(seconds) }
                    }
                }
                .transition(.opacity.animation(.easeOut(duration: 0.15)))
            } else {
                if let crumblesAt, !ticked, !reduceMotion {
                    TimelineView(.animation) { context in
                        CoinDust(progress: context.date.timeIntervalSince(crumblesAt) / Self.crumbles)
                    }
                    .frame(width: 60, height: 60)
                }
                Image(systemName: symbol)
                    .font(.system(size: 12, weight: .heavy))
                    .foregroundStyle(.white)
                    .frame(width: 24, height: 24)
                    .background(color, in: Circle())
                    .scaleEffect(ticked ? 1 : 0.3)
                    .opacity(ticked ? 1 : 0)
            }
        }
        // Where the last coin of the animation lands.
        .background {
            Color.clear.frame(width: Self.coin, height: Self.coin)
                .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { flight.pillCoin = $0 }
        }
    }

    private func spinning(_ seconds: Double) -> some View {
        Canvas { context, size in
            let radius = Self.coin / 2
            Coin(
                center: CGPoint(x: size.width / 2, y: size.height / 2), radius: radius, yaw: Coin.spin(seconds),
                front: trip.coin, back: .token("USDC"), thickness: Coin.thickness(for: radius)
            )
            .draw(in: context)
        }
    }

    private var symbol: String {
        switch flight.outcome {
        case .returned: "arrow.uturn.backward"
        case .failed: "exclamationmark"
        default: "checkmark"
        }
    }

    private var color: Color { flight.outcome == .sent ? Theme.confirmed : Theme.warning }
}

/// The pill's coin coming apart: silver grains let go from the top and drift off.
private struct CoinDust: View {
    let progress: Double

    var body: some View {
        Canvas { context, size in
            let radius = FlightPill.coin / 2, grain: CGFloat = 1.4
            let middle = CGPoint(x: size.width / 2, y: size.height / 2)
            var random = SeededRandom(seed: 11)
            var y = -radius
            while y < radius {
                var x = -radius
                while x < radius {
                    let leave = Double.random(in: 0...0.35, using: &random) + Double((y + radius) / (radius * 2)) * 0.25
                    let drift = CGFloat.random(in: -5...9, using: &random), rise = CGFloat.random(in: 2...11, using: &random)
                    let tone = Double.random(in: 0.62...0.95, using: &random)
                    if x * x + y * y <= radius * radius {
                        let age = min(max((progress - leave) / 0.4, 0), 1)
                        if age < 1 {
                            let at = CGPoint(x: middle.x + x + drift * age, y: middle.y + y - rise * age)
                            context.fill(Path(CGRect(origin: at, size: CGSize(width: grain, height: grain))), with: .color(Color(white: tone).opacity(1 - age)))
                        }
                    }
                    x += grain
                }
                y += grain
            }
        }
        .allowsHitTesting(false)
    }
}
