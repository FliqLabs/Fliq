import SwiftUI

/// The sheet for putting money in or taking it out, after Talise's "Add to Earn": the lender up top, the amount,
/// then what happens to it. The lender switches in place, and the keypad and swipe are the ones sending uses.
struct EarnMoveView: View {
    @State var model: EarnMoveModel
    let onClose: () -> Void
    let onMoved: () -> Void

    var body: some View {
        VStack(spacing: 0) {
            header.padding(.top, 22)
            Group {
                switch model.stage {
                case .amount: amountStep
                case .moving: movingStep
                case .done: doneStep
                case .failed: failedStep
                }
            }
            .transition(.asymmetric(insertion: .opacity.combined(with: .scale(scale: 0.97)), removal: .opacity))
        }
        .padding(.horizontal, 20)
        .animation(.spring(response: 0.45, dampingFraction: 0.85), value: model.stage)
        .interactiveDismissDisabled(model.stage == .moving || model.isWorking)
        .task { await model.loadAvailable() }
        .sensoryFeedback(.success, trigger: model.stage == .done)
        .onChange(of: model.stage) { _, stage in if stage == .done { onMoved() } }
    }

    private var title: String { model.direction == .in ? "Add to Earn" : "Move to balance" }

    private var header: some View {
        HStack(spacing: 10) {
            EarnProductLogo(id: model.product.id, size: 30)
                .id(model.product.id)
                .transition(.scale.combined(with: .opacity))
            Text(title).font(.system(size: 18, weight: .semibold))
            Spacer()
            Button(action: onClose) {
                Icon("xmark", size: 13)
                    .foregroundStyle(Theme.textSecondary)
                    .frame(width: 34, height: 34)
                    .fliqGlass(Circle(), interactive: true)
            }
            .buttonStyle(.pressable(scale: 0.9))
            .disabled(model.stage == .moving)
            .accessibilityLabel("Close")
            .accessibilityIdentifier("earn.close")
        }
        .animation(.spring(response: 0.4, dampingFraction: 0.8), value: model.product.id)
    }

    private var amountStep: some View {
        VStack(spacing: 14) {
            Spacer(minLength: 8)
            Text(amountString)
                .font(.system(size: 60, weight: .semibold))
                .tracking(-1.5)
                .monospacedDigit()
                .foregroundStyle(model.amountText.isEmpty ? Theme.textTertiary : Theme.textPrimary)
                .contentTransition(.numericText())
                .lineLimit(1)
                .minimumScaleFactor(0.5)
                .animation(.snappy(duration: 0.2), value: model.amountText)
                .modifier(Shake(animatableData: model.isOverAvailable ? 1 : 0))
                .animation(.default, value: model.isOverAvailable)
                .accessibilityIdentifier("earn.amount")
            HStack(spacing: 8) {
                Text(availableText)
                    .font(.system(size: 14, weight: model.isOverAvailable ? .medium : .regular))
                    .foregroundStyle(model.isOverAvailable ? Theme.danger : Theme.textSecondary)
                    .contentTransition(.interpolate)
                Button(model.direction == .in ? "Use all" : "All") { model.useAll() }
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.textPrimary)
                    .padding(.horizontal, 11)
                    .frame(height: 28)
                    .fliqGlass(Capsule(), interactive: true)
                    .buttonStyle(.pressable(scale: 0.94))
                    .disabled(model.available == nil)
                    .accessibilityIdentifier("earn.all")
            }
            .animation(.snappy, value: model.isOverAvailable)
            Spacer(minLength: 8)
            details
            if let problem = model.problem {
                HStack(alignment: .top, spacing: 10) {
                    Icon("exclamationmark.circle", size: 16).foregroundStyle(Theme.warning)
                    Text(problem).font(.system(size: 14)).foregroundStyle(Theme.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.warning.opacity(0.1), in: RoundedRectangle(cornerRadius: 14))
                .transition(.opacity.combined(with: .move(edge: .bottom)))
            }
            AmountKeypad(text: model.amountText) { model.type($0) }
            SwipeToSend(
                title: swipeTitle,
                workingTitle: model.approved ? "Moving" : "Face ID",
                isWorking: model.isWorking,
                isEnabled: model.canMove
            ) { Task { await model.move() } }
            .accessibilityIdentifier("earn.swipe")
            Text("Variable rate. Taking money out depends on what the lender has free.")
                .font(.system(size: 11))
                .foregroundStyle(Theme.textTertiary)
                .padding(.bottom, 4)
        }
        .animation(.snappy, value: model.problem)
    }

    /// Where it goes and from where, and what it should earn, each figure rolling as the amount changes.
    private var details: some View {
        DetailCard {
            DetailRow(label: model.direction == .in ? "Earn in" : "Take from") {
                if model.choices.count > 1 {
                    Menu {
                        ForEach(model.choices) { choice in
                            Button {
                                model.choose(choice)
                            } label: {
                                Text("\(choice.name) · \(EarnRate.percent(choice.apy)) APY")
                            }
                        }
                    } label: {
                        HStack(spacing: 5) {
                            Text(productLabel).foregroundStyle(Theme.textPrimary)
                            Icon("chevron.up.chevron.down", size: 11).foregroundStyle(Theme.textTertiary)
                        }
                    }
                    .accessibilityIdentifier("earn.switch")
                } else {
                    Text(productLabel)
                }
            }
            DetailRow(model.direction == .in ? "Pay from" : "Lands in", "fliq balance")
            if model.direction == .in {
                DetailRow(label: "Est. per year") {
                    Text("$" + Money.grouped(yearly, decimals: 2))
                        .foregroundStyle(yearly > 0 ? Theme.confirmed : Theme.textPrimary)
                        .contentTransition(.numericText(value: yearly))
                        .animation(.snappy, value: yearly)
                }
            }
            DetailRow("Network fee", "Paid by fliq", isLast: true)
        }
    }

    private var productLabel: String { "\(model.product.name) · \(EarnRate.percent(model.product.apy)) APY" }

    private var movingStep: some View {
        VStack(spacing: 18) {
            Spacer()
            EarnMovingMark(logo: model.product.id)
            Text(model.direction == .in ? "Putting it to work" : "Bringing it back")
                .font(.system(size: 20, weight: .semibold))
            Text("This takes a few seconds.")
                .font(.system(size: 15))
                .foregroundStyle(Theme.textSecondary)
            Spacer()
        }
        .frame(maxWidth: .infinity)
    }

    private var doneStep: some View {
        VStack(spacing: 16) {
            Spacer()
            SentCelebration(
                symbol: "$",
                amount: Double((model.moved ?? model.amount ?? .zero).baseUnits) / 1_000_000,
                caption: model.direction == .in ? "Now earning in \(model.product.name)" : "Back in your balance"
            ) {
                VStack(spacing: 0) {
                    DetailRow(model.direction == .in ? "To" : "From", model.product.name)
                    DetailRow("Rate today", "\(EarnRate.percent(model.product.apy)) APY")
                    DetailRow("Network fee", "Paid by fliq", isLast: true)
                }
                .fliqGlass(RoundedRectangle(cornerRadius: 20, style: .continuous))
                .padding(.top, 10)
            }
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

    private var amountString: String { "$" + (model.amountText.isEmpty ? "0" : model.amountText) }

    private var availableText: String {
        guard let available = model.available else { return "Checking your balance" }
        if model.isOverAvailable {
            return model.direction == .in ? "More than your balance of $\(Money.dollars(available))" : "More than the $\(Money.dollars(available)) in \(model.product.name)"
        }
        return model.direction == .in ? "Balance $\(Money.dollars(available))" : "In \(model.product.name) $\(Money.dollars(available))"
    }

    /// At today's rate: an estimate, since rates move.
    private var yearly: Double {
        Double((model.amount ?? .zero).baseUnits) / Double(TokenAmount.base) * model.product.rate
    }

    private var swipeTitle: String {
        if model.isOverAvailable { return model.direction == .in ? "More than your balance" : "More than you have in it" }
        guard let amount = model.amount else { return "Enter an amount" }
        return model.direction == .in ? "Swipe to add $\(Money.dollars(amount))" : "Swipe to move $\(Money.dollars(amount))"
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

