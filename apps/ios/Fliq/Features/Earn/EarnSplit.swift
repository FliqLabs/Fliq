import SwiftUI

/// All of someone's dollars as one bar: what they can spend on the left, what is earning on the right, in green that
/// flows while it works. Dragging the handle changes the split; both figures roll with the finger, a haptic ticks each
/// step, and letting go asks to confirm. fliq's own take on moving money into and out of Earn (17 Dec 2026).
struct EarnSplit: View {
    let spendable: Double
    let earning: Double
    /// The most one move can take out: what the biggest lender holds.
    let maxOut: Double
    /// Dollars moving: above zero into Earn, below zero back to the balance.
    @Binding var delta: Double
    var enabled = true
    let onRelease: () -> Void

    @State private var origin: Double?
    @State private var nudge: CGFloat = 0
    @State private var flow: CGFloat = -0.4
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private static let height: CGFloat = 68

    private var total: Double { spendable + earning }
    private var earnShown: Double { earning + delta }
    private var share: Double { total > 0 ? max(0, min(1, earnShown / total)) : 0 }

    /// Whole dollars for most balances, finer for small ones, coarser for big ones, so the bar never feels sticky.
    private var step: Double {
        switch total {
        case ..<10: 0.1
        case ..<300: 1
        case ..<3000: 5
        default: 25
        }
    }

    var body: some View {
        VStack(spacing: 14) {
            HStack(alignment: .bottom) {
                figure("Balance", spendable - delta, tint: Theme.textPrimary, alignment: .leading)
                Spacer()
                figure("Earning", earnShown, tint: Theme.confirmed, alignment: .trailing)
            }
            bar
        }
        .sensoryFeedback(.selection, trigger: delta)
        .onAppear(perform: invite)
    }

    private func figure(_ title: String, _ value: Double, tint: Color, alignment: HorizontalAlignment) -> some View {
        VStack(alignment: alignment, spacing: 3) {
            Text(title).font(.system(size: 13)).foregroundStyle(Theme.textSecondary)
            Text("$" + Money.grouped(max(0, value), decimals: 2))
                .font(.system(size: 22, weight: .semibold))
                .monospacedDigit()
                .foregroundStyle(tint)
                .contentTransition(.numericText(value: value))
                .animation(.snappy(duration: 0.18), value: value)
        }
    }

    private var bar: some View {
        GeometryReader { geo in
            let width = geo.size.width
            let earnWidth = share > 0 ? max(14, width * share) : 0
            let handleX = min(width - 16, max(16, width - earnWidth))
            ZStack(alignment: .leading) {
                RoundedRectangle(cornerRadius: 20, style: .continuous).fill(Theme.surfaceRaised)
                earnFill
                    .frame(width: earnWidth)
                    .frame(maxWidth: .infinity, alignment: .trailing)
                handle
                    .offset(x: handleX - 4 + nudge)
            }
            .animation(origin == nil ? .spring(response: 0.45, dampingFraction: 0.8) : .interactiveSpring(response: 0.18), value: delta)
            .contentShape(Rectangle())
            .gesture(drag(width: width))
        }
        .frame(height: Self.height)
        .opacity(enabled ? 1 : 0.5)
        .allowsHitTesting(enabled)
        .accessibilityElement()
        .accessibilityLabel("Balance $\(Money.grouped(spendable - delta, decimals: 2)), earning $\(Money.grouped(earnShown, decimals: 2))")
        .accessibilityAdjustableAction { direction in
            let next = direction == .increment ? delta + step : delta - step
            delta = clamp(next)
        }
        .accessibilityIdentifier("earn.split")
    }

    /// Green that keeps moving left to right, so earning looks like it is happening.
    private var earnFill: some View {
        RoundedRectangle(cornerRadius: 20, style: .continuous)
            .fill(LinearGradient(colors: [Color(hex: 0x1E8C46), Theme.confirmed], startPoint: .leading, endPoint: .trailing))
            .overlay {
                GeometryReader { geo in
                    LinearGradient(colors: [.clear, Color.white.opacity(0.22), .clear], startPoint: .leading, endPoint: .trailing)
                        .frame(width: max(40, geo.size.width * 0.45))
                        .offset(x: flow * geo.size.width)
                }
                .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
                .allowsHitTesting(false)
            }
            .onAppear {
                guard !reduceMotion else { return }
                withAnimation(.easeInOut(duration: 2.4).repeatForever(autoreverses: false)) { flow = 1.1 }
            }
    }

    private var handle: some View {
        Capsule()
            .fill(Theme.textPrimary)
            .frame(width: 8, height: Self.height - 18)
            .shadow(color: .black.opacity(0.5), radius: 6)
            .scaleEffect(origin == nil ? 1 : 1.12)
            .animation(.spring(response: 0.3, dampingFraction: 0.6), value: origin == nil)
    }

    /// Follows the finger from where it started, rather than jumping to it.
    private func drag(width: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 4)
            .onChanged { value in
                if origin == nil { origin = delta }
                let moved = -Double(value.translation.width / max(width, 1)) * total
                let next = ((origin ?? 0) + moved) / step
                delta = clamp(next.rounded() * step)
            }
            .onEnded { _ in
                origin = nil
                onRelease()
            }
    }

    /// Within the money there is, and exact at both ends so "all of it" means all of it.
    private func clamp(_ value: Double) -> Double {
        let most = spendable
        let least = -min(maxOut, earning)
        if value >= most - step / 2 { return most }
        if value <= least + step / 2 { return least }
        return value
    }

    /// The first time, with nothing earning yet, the handle leans left twice to show it moves.
    private func invite() {
        guard earning == 0, spendable > 0, !reduceMotion else { return }
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(900))
            for _ in 0..<2 {
                withAnimation(.spring(response: 0.3, dampingFraction: 0.5)) { nudge = -22 }
                try? await Task.sleep(for: .milliseconds(260))
                withAnimation(.spring(response: 0.35, dampingFraction: 0.6)) { nudge = 0 }
                try? await Task.sleep(for: .milliseconds(380))
            }
        }
    }
}

/// What a sum adds up to at today's rate, over a month, a year and five years. It follows the split while dragging.
struct EarnAddsUp: View {
    let principal: Double
    let apy: Double

    var body: some View {
        HStack(spacing: 10) {
            tile("A month", years: 1.0 / 12)
            tile("A year", years: 1)
            tile("5 years", years: 5)
        }
    }

    private func tile(_ title: String, years: Double) -> some View {
        let gain = principal * (pow(1 + apy, years) - 1)
        return VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.system(size: 13)).foregroundStyle(Theme.textSecondary)
            Text("+$" + Money.grouped(gain, decimals: 2))
                .font(.system(size: 17, weight: .semibold))
                .monospacedDigit()
                .foregroundStyle(gain > 0 ? Theme.confirmed : Theme.textTertiary)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
                .contentTransition(.numericText(value: gain))
                .animation(.snappy(duration: 0.2), value: gain)
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .fliqGlass(RoundedRectangle(cornerRadius: 20, style: .continuous))
    }
}

/// After letting go: what is about to move, then swipe and Face ID, then it settles. Slides up over the screen.
struct EarnConfirmCard: View {
    @Bindable var move: EarnMoveModel
    let onCancel: () -> Void
    let onExact: () -> Void

    var body: some View {
        VStack(spacing: 14) {
            switch move.stage {
            case .amount: asking
            case .moving: status(mark: AnyView(EarnSpinner()), "Moving it now", "A few seconds.")
            case .done: status(mark: AnyView(EarnTick()), move.direction == .in ? "Now earning" : "Back in your balance", nil)
            case .failed:
                status(mark: AnyView(Icon("exclamationmark.circle", size: 34).foregroundStyle(Theme.warning)), "That didn't go through", "Nothing moved.")
                Button("Close", action: onCancel)
                    .font(.system(size: 16, weight: .semibold))
                    .accessibilityIdentifier("earn.confirm.close")
            }
        }
        .padding(20)
        .frame(maxWidth: .infinity)
        .fliqGlass(RoundedRectangle(cornerRadius: 30, style: .continuous))
        .animation(.spring(response: 0.4, dampingFraction: 0.85), value: move.stage)
        .animation(.snappy, value: move.problem)
    }

    private var asking: some View {
        VStack(spacing: 14) {
            HStack(alignment: .top, spacing: 12) {
                EarnProductLogo(id: move.product.id, size: 38)
                VStack(alignment: .leading, spacing: 3) {
                    Text(headline).font(.system(size: 18, weight: .semibold)).monospacedDigit()
                    Text(detail).font(.system(size: 13)).foregroundStyle(Theme.textSecondary)
                }
                Spacer(minLength: 0)
                Button(action: onCancel) {
                    Icon("xmark", size: 12)
                        .foregroundStyle(Theme.textSecondary)
                        .frame(width: 30, height: 30)
                        .background(Theme.surfaceRaised, in: Circle())
                }
                .buttonStyle(.pressable(scale: 0.9))
                .disabled(move.isWorking)
                .accessibilityLabel("Cancel")
                .accessibilityIdentifier("earn.confirm.cancel")
            }
            if let problem = move.problem {
                Text(problem)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.warning)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .transition(.opacity)
            }
            SwipeToSend(
                title: "Swipe to confirm",
                workingTitle: move.approved ? "Moving" : "Face ID",
                isWorking: move.isWorking,
                isEnabled: move.canMove
            ) { Task { await move.move() } }
            .accessibilityIdentifier("earn.swipe")
            Button("Type an exact amount", action: onExact)
                .font(.system(size: 14, weight: .medium))
                .foregroundStyle(Theme.textSecondary)
                .disabled(move.isWorking)
                .accessibilityIdentifier("earn.exact")
        }
    }

    private var headline: String {
        let amount = "$" + Money.dollars(move.amount ?? .zero)
        return move.direction == .in ? "Put \(amount) to work" : "Bring \(amount) back"
    }

    private var detail: String {
        move.direction == .in
            ? "In \(move.product.name) at \(EarnRate.percent(move.product.apy)) a year. fliq pays the fee."
            : "From \(move.product.name) to your balance, in seconds. fliq pays the fee."
    }

    private func status(mark: AnyView, _ title: String, _ subtitle: String?) -> some View {
        VStack(spacing: 10) {
            mark.frame(height: 56)
            Text(title).font(.system(size: 18, weight: .semibold))
            if let subtitle { Text(subtitle).font(.system(size: 14)).foregroundStyle(Theme.textSecondary) }
        }
        .padding(.vertical, 8)
        .transition(.scale(scale: 0.9).combined(with: .opacity))
    }
}

private struct EarnSpinner: View {
    @State private var spin = false

    var body: some View {
        Circle()
            .trim(from: 0, to: 0.3)
            .stroke(Theme.confirmed, style: StrokeStyle(lineWidth: 4, lineCap: .round))
            .frame(width: 44, height: 44)
            .rotationEffect(.degrees(spin ? 360 : 0))
            .onAppear { withAnimation(.linear(duration: 0.8).repeatForever(autoreverses: false)) { spin = true } }
    }
}

/// A green tick that draws itself.
private struct EarnTick: View {
    @State private var drawn = false

    var body: some View {
        ZStack {
            Circle().fill(Theme.confirmed).frame(width: 52, height: 52).scaleEffect(drawn ? 1 : 0.4)
            Path { path in
                path.move(to: CGPoint(x: 16, y: 27))
                path.addLine(to: CGPoint(x: 23, y: 34))
                path.addLine(to: CGPoint(x: 37, y: 19))
            }
            .trim(from: 0, to: drawn ? 1 : 0)
            .stroke(Color.black, style: StrokeStyle(lineWidth: 4, lineCap: .round, lineJoin: .round))
            .frame(width: 52, height: 52)
        }
        .onAppear { withAnimation(.spring(response: 0.45, dampingFraction: 0.6).delay(0.05)) { drawn = true } }
    }
}
