import SwiftUI

/// The amount screen for putting money in or taking it out: the number, what it earns, the lenders side by side, the
/// keypad and one slide. The same sheet then follows the move to done.
struct EarnMoveView: View {
    @State var model: EarnMoveModel
    let onClose: () -> Void
    let onMoved: () -> Void
    /// How far the slide has gone: the amount turns green as the money goes to work.
    @State private var slid = 0.0
    @Namespace private var space

    /// The step on screen. It follows `model.stage` a beat later, so one step is gone before the next arrives.
    @State private var step = EarnMoveModel.Stage.amount
    @State private var away = false

    var body: some View {
        Group {
            switch step {
            case .amount: amountStep
            case .moving: movingStep
            case .done: doneStep
            case .failed: failedStep
            }
        }
        .opacity(away ? 0 : 1)
        .scaleEffect(away ? 0.97 : 1)
        .padding(.horizontal, 20)
        .interactiveDismissDisabled(model.isWorking && !model.isSlow)
        .task { await model.loadAvailable() }
        .task(id: model.stage) { await show(model.stage) }
        .sensoryFeedback(.success, trigger: model.stage == .done)
        .onChange(of: model.stage) { _, stage in if stage == .done { onMoved() } }
    }

    private func show(_ stage: EarnMoveModel.Stage) async {
        guard stage != step else { return }
        withAnimation(.easeOut(duration: 0.14)) { away = true }
        try? await Task.sleep(for: .milliseconds(150))
        guard !Task.isCancelled else { return }
        step = stage
        withAnimation(.spring(response: 0.4, dampingFraction: 0.85)) { away = false }
    }

    private var header: some View {
        Text(model.direction == .in ? "Add to Earn" : "Withdraw")
            .font(.system(size: 17, weight: .semibold))
            .frame(maxWidth: .infinity, minHeight: 36)
            .overlay(alignment: .trailing) {
                Button(action: onClose) {
                    Icon("xmark", size: 13)
                        .foregroundStyle(Theme.textSecondary)
                        .frame(width: 36, height: 36)
                        .fliqGlass(Circle(), interactive: true)
                }
                .buttonStyle(.pressable(scale: 0.9))
                .disabled(model.isWorking)
                .accessibilityLabel("Close")
                .accessibilityIdentifier("earn.close")
            }
    }

    // MARK: Amount

    private var amountStep: some View {
        VStack(spacing: 0) {
            header.padding(.top, 18)
            Spacer(minLength: 12)
            amount
            note.padding(.top, 6)
            useAll.padding(.top, 16)
            Spacer(minLength: 12)
            if model.choices.count > 1 { lenders.padding(.bottom, 14) }
            AmountKeypad(text: model.amountText) { model.type($0) }
            SwipeToSend(
                title: swipeTitle,
                workingTitle: model.approved ? "Moving" : "Face ID",
                isWorking: model.isWorking,
                isEnabled: model.canMove,
                progress: $slid
            ) { Task { await model.move() } }
            .accessibilityIdentifier("earn.swipe")
            .padding(.top, 10)
            .padding(.bottom, 8)
        }
    }

    private var amount: some View {
        Text("$" + (model.amountText.isEmpty ? "0" : model.amountText))
            .font(.system(size: 72, weight: .semibold))
            .tracking(-2)
            .monospacedDigit()
            .foregroundStyle(model.amountText.isEmpty ? Theme.textTertiary : model.isOverAvailable ? Theme.danger : Theme.textPrimary)
            .overlay {
                Text("$" + (model.amountText.isEmpty ? "0" : model.amountText))
                    .font(.system(size: 72, weight: .semibold))
                    .tracking(-2)
                    .monospacedDigit()
                    .foregroundStyle(Theme.confirmed)
                    .opacity(model.canMove ? slid : 0)
                    .accessibilityHidden(true)
            }
            .contentTransition(.numericText())
            .lineLimit(1)
            .minimumScaleFactor(0.5)
            .animation(.snappy(duration: 0.2), value: model.amountText)
            .modifier(Shake(animatableData: model.isOverAvailable ? 1 : 0))
            .animation(.default, value: model.isOverAvailable)
            .accessibilityIdentifier("earn.amount")
    }

    /// One line under the amount: what it earns a year, or what went wrong.
    private var note: some View {
        Group {
            if let problem = model.problem {
                Text(problem).foregroundStyle(Theme.warning)
            } else if model.direction == .in, yearly >= 0.01, !model.isOverAvailable {
                Text("Earns about $\(Money.grouped(yearly, decimals: 2)) a year")
                    .foregroundStyle(Theme.confirmed)
                    .contentTransition(.numericText(value: yearly))
                    .accessibilityIdentifier("earn.estimate")
            } else {
                Text(" ").accessibilityHidden(true)
            }
        }
        .font(.system(size: 16, weight: .medium))
        .monospacedDigit()
        .multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
        .transition(.opacity)
        .animation(.snappy(duration: 0.25), value: yearly)
        .animation(.snappy, value: model.problem)
    }

    /// What there is to move, and the way to move all of it, in one button.
    private var useAll: some View {
        Button { model.useAll() } label: {
            Text(model.available.map { (model.isOverAvailable ? "You have $" : "Use all $") + Money.dollars($0) } ?? "Use all")
                .font(.system(size: 14, weight: .semibold))
                .monospacedDigit()
                .foregroundStyle(model.isOverAvailable ? Theme.danger : Theme.textSecondary)
                .contentTransition(.interpolate)
                .padding(.horizontal, 14)
                .frame(height: 34)
                .background(model.isOverAvailable ? Theme.danger.opacity(0.14) : Theme.surfaceRaised, in: Capsule())
        }
        .buttonStyle(.pressable(scale: 0.94))
        .disabled(model.available == nil || model.isWorking)
        .animation(.snappy, value: model.isOverAvailable)
        .animation(.snappy, value: model.available)
        .accessibilityIdentifier("earn.all")
    }

    /// The lenders side by side. The light behind the picked one slides across.
    private var lenders: some View {
        HStack(spacing: 4) {
            ForEach(model.choices) { choice in
                let picked = choice.id == model.product.id
                Button {
                    withAnimation(.spring(response: 0.35, dampingFraction: 0.8)) { model.choose(choice) }
                } label: {
                    HStack(spacing: 10) {
                        EarnProductLogo(id: choice.id, size: 30)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(choice.name).font(.system(size: 15, weight: .semibold)).foregroundStyle(Theme.textPrimary)
                            Text(model.direction == .in ? EarnRate.percent(choice.apy) : "$" + Money.dollars(choice.balance))
                                .font(.system(size: 13, weight: .medium))
                                .monospacedDigit()
                                .foregroundStyle(picked && model.direction == .in ? Theme.confirmed : Theme.textSecondary)
                        }
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                        Spacer(minLength: 0)
                    }
                    .opacity(picked ? 1 : 0.6)
                    .padding(.horizontal, 12)
                    .frame(maxWidth: .infinity, minHeight: 56)
                    .background {
                        if picked {
                            RoundedRectangle(cornerRadius: 18, style: .continuous)
                                .fill(Color.white.opacity(0.1))
                                .matchedGeometryEffect(id: "picked", in: space)
                        }
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(picked ? .isSelected : [])
                .accessibilityIdentifier("earn.pick.\(choice.id)")
            }
        }
        .padding(4)
        .background(Color.white.opacity(0.04), in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        .disabled(model.isWorking)
        .sensoryFeedback(.selection, trigger: model.product.id)
    }

    /// At today's rate: an estimate, since rates move.
    private var yearly: Double {
        Double((model.amount ?? .zero).baseUnits) / Double(TokenAmount.base) * model.product.rate
    }

    private var swipeTitle: String {
        if model.isOverAvailable { return "Not enough" }
        guard let amount = model.amount else { return "Enter an amount" }
        return model.direction == .in ? "Slide to add $\(Money.dollars(amount))" : "Slide to withdraw $\(Money.dollars(amount))"
    }

    // MARK: After the slide

    private var movingStep: some View {
        VStack(spacing: 22) {
            Spacer()
            EarnMovingMark(logo: model.product.id)
            VStack(spacing: 8) {
                Text(model.direction == .in ? "Putting it to work" : "Bringing it back").font(.system(size: 20, weight: .semibold))
                if model.isSlow {
                    Text("Taking longer than usual. You can close this, it carries on by itself.")
                        .font(.system(size: 15))
                        .foregroundStyle(Theme.textSecondary)
                        .multilineTextAlignment(.center)
                        .transition(.opacity)
                }
            }
            Spacer()
            if model.isSlow { closeButton.transition(.opacity) }
        }
        .frame(maxWidth: .infinity)
        .animation(.smooth, value: model.isSlow)
    }

    private var doneStep: some View {
        VStack(spacing: 16) {
            Spacer()
            SentCelebration(
                symbol: "$",
                amount: Double((model.moved ?? model.amount ?? .zero).baseUnits) / Double(TokenAmount.base),
                caption: model.direction == .in
                    ? "Now earning \(EarnRate.percent(model.product.apy)) a year with \(model.product.name)"
                    : "Back in your balance"
            ) { EmptyView() }
            Spacer()
            closeButton
        }
    }

    private var closeButton: some View {
        Button(action: onClose) {
            Text("Done")
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(Color.black)
                .frame(maxWidth: .infinity, minHeight: 56)
                .background(Theme.textPrimary, in: Capsule())
        }
        .buttonStyle(.pressable(scale: 0.97))
        .padding(.bottom, 8)
        .accessibilityIdentifier("earn.done")
    }

    private var failedStep: some View {
        VStack(spacing: 14) {
            Spacer()
            Icon("exclamationmark.circle", size: 44).foregroundStyle(Theme.warning)
            Text("That didn't go through").font(.system(size: 22, weight: .bold))
            Text("Nothing moved. Your dollars are where they were.")
                .font(.system(size: 15))
                .foregroundStyle(Theme.textSecondary)
                .multilineTextAlignment(.center)
            Spacer()
            closeButton
        }
        .frame(maxWidth: .infinity)
    }
}

/// While the move confirms: the lender's mark with a ring running round it.
private struct EarnMovingMark: View {
    let logo: String
    @State private var spin = false

    var body: some View {
        ZStack {
            Circle().stroke(Theme.hairline, lineWidth: 4)
            Circle()
                .trim(from: 0, to: 0.28)
                .stroke(Theme.confirmed, style: StrokeStyle(lineWidth: 4, lineCap: .round))
                .rotationEffect(.degrees(spin ? 360 : 0))
            EarnProductLogo(id: logo, size: 56)
        }
        .frame(width: 92, height: 92)
        .onAppear { withAnimation(.linear(duration: 0.9).repeatForever(autoreverses: false)) { spin = true } }
    }
}
