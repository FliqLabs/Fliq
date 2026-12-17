import SwiftUI

/// How much to put in or take out, then swipe and Face ID. The same keypad and swipe as sending, so it feels the same.
struct EarnMoveView: View {
    @State var model: EarnMoveModel
    let onDone: () -> Void

    var body: some View {
        Group {
            switch model.stage {
            case .amount: amountStep
            case .moving: movingStep
            case .done: doneStep
            case .failed: failedStep
            }
        }
        .fliqScreen(model.direction == .in ? "Deposit" : "Withdraw")
        .navigationBarBackButtonHidden(model.stage != .amount)
        .toolbar {
            if model.stage == .done || model.stage == .failed {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done", action: onDone)
                        .fontWeight(.semibold)
                        .accessibilityIdentifier("earn.done")
                }
            }
        }
        .task { await model.loadAvailable() }
        .sensoryFeedback(.success, trigger: model.stage == .done)
    }

    private var amountStep: some View {
        VStack(spacing: 16) {
            HStack(spacing: 12) {
                EarnProductLogo(id: model.product.id, size: 36)
                VStack(alignment: .leading, spacing: 2) {
                    Text(model.direction == .in ? "To \(model.product.name)" : "From \(model.product.name)")
                        .font(.system(size: 15, weight: .semibold))
                    Text("\(EarnRate.percent(model.product.apy)) APY · Flexible")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.confirmed)
                }
                Spacer()
            }
            .padding(.top, 8)
            Spacer(minLength: 0)
            Text(amountString)
                .font(.system(size: 56, weight: .bold))
                .monospacedDigit()
                .foregroundStyle(amountColor)
                .contentTransition(.numericText())
                .lineLimit(1)
                .minimumScaleFactor(0.5)
                .animation(.snappy(duration: 0.2), value: model.amountText)
                .accessibilityIdentifier("earn.amount")
            HStack {
                Text(availableText).font(.system(size: 14)).foregroundStyle(Theme.textSecondary)
                Spacer()
                Button(model.direction == .in ? "Use all" : "All") { model.useAll() }
                    .font(.system(size: 14, weight: .semibold))
                    .padding(.horizontal, 12)
                    .frame(height: 32)
                    .fliqGlass(Capsule())
                    .buttonStyle(.pressable(scale: 0.96))
                    .disabled(model.available == nil)
                    .accessibilityIdentifier("earn.all")
            }
            if let yearly {
                DetailCard {
                    DetailRow(model.direction == .in ? "Earns in a year" : "Lands in", model.direction == .in ? yearly : "Your balance, in seconds")
                    DetailRow("Network fee", "Paid by fliq", isLast: true)
                }
            }
            if let problem = model.problem {
                HStack(alignment: .top, spacing: 10) {
                    Icon("exclamationmark.circle", size: 16).foregroundStyle(Theme.warning)
                    Text(problem).font(.system(size: 14)).foregroundStyle(Theme.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.warning.opacity(0.1), in: RoundedRectangle(cornerRadius: 14))
            }
            Spacer(minLength: 0)
            AmountKeypad(text: model.amountText) { model.type($0) }
            SwipeToSend(
                title: swipeTitle,
                workingTitle: model.approved ? "Moving" : "Face ID",
                isWorking: model.isWorking,
                isEnabled: model.canMove
            ) { Task { await model.move() } }
            .accessibilityIdentifier("earn.swipe")
        }
        .padding(.bottom, 8)
    }

    private var movingStep: some View {
        VStack(spacing: 18) {
            Spacer()
            ProgressView().controlSize(.large).tint(Theme.textPrimary)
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
        }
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
        }
        .frame(maxWidth: .infinity)
    }

    private var amountString: String { "$" + (model.amountText.isEmpty ? "0" : model.amountText) }

    private var amountColor: Color {
        model.amountText.isEmpty ? Theme.textTertiary : model.isOverAvailable ? Theme.warning : Theme.textPrimary
    }

    private var availableText: String {
        guard let available = model.available else { return "Checking" }
        return model.direction == .in
            ? "Balance $\(Money.dollars(available))"
            : "In \(model.product.name) $\(Money.dollars(available))"
    }

    /// At today's rate, compounded the way the protocols do it: an estimate, since rates move.
    private var yearly: String? {
        guard let amount = model.amount else { return model.direction == .out ? "" : nil }
        let value = Double(amount.baseUnits) / 1_000_000 * model.product.rate
        return "About $" + value.formatted(.number.precision(.fractionLength(2)).locale(Locale(identifier: "en_US")))
    }

    private var swipeTitle: String {
        if model.isOverAvailable { return model.direction == .in ? "More than your balance" : "More than you have in it" }
        guard let amount = model.amount else { return "Enter an amount" }
        return model.direction == .in ? "Swipe to deposit $\(Money.dollars(amount))" : "Swipe to withdraw $\(Money.dollars(amount))"
    }
}
