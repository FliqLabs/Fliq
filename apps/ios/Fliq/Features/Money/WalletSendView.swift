import SwiftUI
import UIKit

/// Send dollars to any Solana wallet: paste the address, pick the amount, approve with Face ID, watch it land.
struct WalletSendView: View {
    @State var model: WalletSendModel
    let onDone: () -> Void
    @Environment(\.openURL) private var openURL
    @FocusState private var addressFocused: Bool

    var body: some View {
        VStack(spacing: 16) {
            switch model.stage {
            case .address: addressStep
            case .amount: amountStep
            case .sending, .done, .failed: progressStep
            }
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 12)
        .fliqScreen()
        .task { await model.loadBalance() }
        .animation(.snappy(duration: 0.3), value: model.stage)
    }

    // MARK: Address

    private var addressStep: some View {
        VStack(alignment: .leading, spacing: 14) {
            header
            VStack(alignment: .leading, spacing: 8) {
                Text("Wallet address").font(.system(size: 14)).foregroundStyle(Theme.textSecondary)
                HStack(spacing: 10) {
                    TextField("Paste a Solana address", text: $model.address, axis: .vertical)
                        .font(.system(size: 16, design: .monospaced))
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .lineLimit(1...3)
                        .focused($addressFocused)
                        .submitLabel(.done)
                    if model.address.isEmpty {
                        Button {
                            model.paste(UIPasteboard.general.string)
                        } label: {
                            Label("Paste", systemImage: "doc.on.clipboard").font(.system(size: 14, weight: .semibold))
                        }
                        .buttonStyle(.pressable(scale: 0.95))
                        .padding(.horizontal, 12)
                        .frame(height: 34)
                        .fliqGlass(Capsule())
                    } else {
                        Button { model.address = "" } label: {
                            Icon("xmark.circle.fill", size: 18).foregroundStyle(Theme.textTertiary)
                        }
                        .accessibilityLabel("Clear address")
                    }
                }
                .padding(14)
                .background(Theme.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                if let problem = model.addressProblem {
                    Text(problem).font(.system(size: 13)).foregroundStyle(Theme.warning)
                }
            }
            note("fliq pays the network fee. Check the address: money sent to the wrong wallet can't be brought back.")
            Spacer(minLength: 0)
            Button("Continue") { model.toAmount() }
                .buttonStyle(PrimaryButtonStyle(filled: true))
                .disabled(!model.canContinue)
        }
        .padding(.top, 4)
    }

    private var header: some View {
        HStack(alignment: .center, spacing: 14) {
            VStack(alignment: .leading, spacing: 6) {
                Text("Send to a wallet").font(.system(size: 26, weight: .bold))
                Text("Dollars arrive as USDC on Solana, in seconds.")
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
            Icon("arrow.up.right", size: 22)
                .foregroundStyle(.black)
                .frame(width: 46, height: 46)
                .background(Theme.confirmed, in: Circle())
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
    }

    // MARK: Amount

    private var amountStep: some View {
        VStack(alignment: .leading, spacing: 14) {
            Button { model.backToAddress() } label: {
                HStack(spacing: 8) {
                    Icon("wallet.bifold", size: 14)
                    Text("To \(model.shortAddress)").font(.system(size: 14, weight: .semibold, design: .monospaced))
                    Icon("pencil", size: 12).foregroundStyle(Theme.textTertiary)
                }
                .padding(.horizontal, 12)
                .frame(height: 34)
                .fliqGlass(Capsule())
            }
            .buttonStyle(.pressable(scale: 0.96))
            .padding(.top, 4)
            VStack(alignment: .leading, spacing: 2) {
                Text("You send").font(.system(size: 14)).foregroundStyle(Theme.textSecondary)
                Text("$" + (model.amountText.isEmpty ? "0" : model.amountText))
                    .font(.system(size: 46, weight: .bold))
                    .monospacedDigit()
                    .foregroundStyle(model.amountText.isEmpty ? Theme.textTertiary : model.isOverBalance ? Theme.warning : Theme.textPrimary)
                    .contentTransition(.numericText())
                    .lineLimit(1)
                    .minimumScaleFactor(0.5)
                    .animation(.snappy(duration: 0.2), value: model.amountText)
            }
            HStack {
                Text(model.balance.map { "Balance $\(Money.dollars($0))" } ?? "Checking your balance")
                    .font(.system(size: 14)).foregroundStyle(Theme.textSecondary)
                Spacer()
                Button("Send all") { model.sendAll() }
                    .font(.system(size: 14, weight: .semibold))
                    .padding(.horizontal, 12)
                    .frame(height: 32)
                    .background(Theme.surface, in: Capsule())
                    .buttonStyle(.pressable(scale: 0.96))
                    .disabled(model.balance == nil)
            }
            DetailCard {
                DetailRow("They get", model.amount.map { "$\(Money.dollars($0)) USDC" } ?? "$0")
                DetailRow("Network fee", "Paid by fliq", isLast: true)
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
            Button { Task { await model.send() } } label: {
                HStack(spacing: 10) {
                    if model.isWorking { ProgressView().tint(.black) }
                    Text(sendTitle)
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(PrimaryButtonStyle(filled: true))
            .disabled(model.amount == nil || model.isOverBalance)
            .allowsHitTesting(!model.isWorking)
            .sensoryFeedback(.impact(weight: .light), trigger: model.isWorking) { _, working in working }
        }
    }

    private var sendTitle: String {
        if model.isWorking { return model.approved ? "Sending" : "Approve with Face ID" }
        if model.isOverBalance { return "More than your balance" }
        guard let amount = model.amount else { return "Enter an amount" }
        return "Send $\(Money.dollars(amount))"
    }

    // MARK: Progress

    private var progressStep: some View {
        VStack(spacing: 18) {
            Spacer()
            ZStack {
                Circle().fill(statusTint.opacity(0.15)).frame(width: 96, height: 96)
                if model.stage == .sending {
                    ProgressView().controlSize(.large).tint(Theme.textPrimary)
                } else {
                    Icon(model.stage == .done ? "checkmark" : "exclamationmark", size: 40).foregroundStyle(statusTint)
                }
            }
            .sensoryFeedback(.success, trigger: model.stage) { _, now in now == .done }
            VStack(spacing: 6) {
                Text(statusTitle).font(.system(size: 24, weight: .bold)).multilineTextAlignment(.center)
                Text(statusDetail)
                    .font(.system(size: 15)).foregroundStyle(Theme.textSecondary).multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
            }
            WalletSendSteps(stage: model.stage)
            Spacer()
            if model.stage == .done, let url = model.explorer {
                Button { openURL(url) } label: { Label("View on Solscan", systemImage: "arrow.up.right.square") }
                    .buttonStyle(PrimaryButtonStyle(capsule: true))
            }
            Button("Done", action: onDone).buttonStyle(PrimaryButtonStyle(capsule: true, glass: true))
        }
    }

    private var statusTint: Color {
        switch model.stage {
        case .done: Theme.confirmed
        case .failed: Theme.warning
        default: Theme.textPrimary
        }
    }

    private var amountWords: String { model.amount.map { "$\(Money.dollars($0))" } ?? "Your dollars" }

    private var statusTitle: String {
        switch model.stage {
        case .done: "\(amountWords) sent"
        case .failed: "It didn't go through"
        default: "Sending \(amountWords)"
        }
    }

    private var statusDetail: String {
        switch model.stage {
        case .done: "It's in \(model.shortAddress) now."
        case .failed: "Nothing left your balance. Try again in a moment."
        default: "To \(model.shortAddress). Usually a few seconds."
        }
    }

    private func note(_ text: String) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Icon("info.circle", size: 15).foregroundStyle(Theme.textSecondary)
            Text(text).font(.system(size: 13)).foregroundStyle(Theme.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// Approved, on Solana, in their wallet.
private struct WalletSendSteps: View {
    let stage: WalletSendModel.Stage

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            row("Approved with Face ID", done: true)
            row("On its way on Solana", done: stage == .done, active: stage == .sending)
            row("In their wallet", done: stage == .done)
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .fliqGlass(RoundedRectangle(cornerRadius: 24, style: .continuous))
        .opacity(stage == .failed ? 0.5 : 1)
    }

    private func row(_ title: String, done: Bool, active: Bool = false) -> some View {
        HStack(spacing: 12) {
            Group {
                if done {
                    Image(systemName: "checkmark.circle.fill").foregroundStyle(Theme.confirmed)
                } else if active {
                    ProgressView().controlSize(.small)
                } else {
                    Circle().strokeBorder(Color.white.opacity(0.25), lineWidth: 1.5).frame(width: 12, height: 12)
                }
            }
            .frame(width: 22, height: 22)
            Text(title).font(.system(size: 15, weight: active ? .semibold : .regular))
                .foregroundStyle(done || active ? Theme.textPrimary : Theme.textTertiary)
        }
    }
}
