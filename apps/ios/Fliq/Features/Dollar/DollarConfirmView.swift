import SwiftUI

/// The last step of every send: who, how much, what they get, then Face ID. The passkey signs only what this shows.
struct DollarConfirmView: View {
    let model: DollarModel
    let draft: DollarSendDraft
    let arrives: String
    let onFinish: () -> Void
    @State private var passkeys = PasskeyAuthenticator()
    @State private var result: DollarSendResult?
    @State private var problem: String?
    @State private var working = false

    var body: some View {
        VStack(spacing: 16) {
            if let result { done(result) } else { review }
        }
        .padding(.horizontal, 20)
        .padding(.bottom, 12)
    }

    private var review: some View {
        VStack(spacing: 16) {
            PersonAvatar(name: draft.toName, size: 64).padding(.top, 24)
            Text("You're sending \(draft.toName)").font(.system(size: 15)).foregroundStyle(Theme.textSecondary)
            HeroAmount(symbol: "$", value: String(DollarWords.dollars(draft.usd).dropFirst()))
            DetailCard {
                DetailRow("They get", received(draft.receive))
                DetailRow("Fee", fee)
                DetailRow("Arrives", arrives, isLast: true)
            }
            if let problem { Text(problem).font(.system(size: 14)).foregroundStyle(Theme.warning).multilineTextAlignment(.center) }
            Spacer(minLength: 8)
            Button { Task { await approve() } } label: {
                if working { ProgressView().tint(Theme.onInverse) } else { IconLabel("Send with Face ID", icon: "faceid") }
            }
            .buttonStyle(PrimaryButtonStyle(filled: true))
            .disabled(working)
            Button("Cancel", action: onFinish)
                .font(.system(size: 15))
                .foregroundStyle(Theme.textSecondary)
        }
    }

    private func done(_ result: DollarSendResult) -> some View {
        VStack(spacing: 12) {
            Icon(result.state == .failed ? "xmark.circle" : "checkmark.circle", size: 56)
                .foregroundStyle(result.state == .failed ? Theme.warning : Theme.confirmed)
                .padding(.top, 48)
            Text(result.state == .failed ? "It didn't go through" : "Sent")
                .font(.system(size: 22, weight: .semibold))
            Text(result.state == .failed ? "Nothing left your balance." : arrives == DollarConfirmView.rightAway ? "It's already in their balance." : "The bank usually shows it in under a minute.")
                .font(.system(size: 15))
                .foregroundStyle(Theme.textSecondary)
                .multilineTextAlignment(.center)
            Spacer()
            Button("Done", action: onFinish).buttonStyle(PrimaryButtonStyle(filled: true))
        }
    }

    static let rightAway = "Right away"
    static let underAMinute = "Usually under a minute"

    private var fee: String {
        (TokenAmount(decimalString: draft.feeUsd) ?? .zero) > .zero ? DollarWords.dollars(draft.feeUsd) : "Free"
    }

    private func received(_ receive: DollarSendDraft.Receive) -> String {
        guard let currency = Currency(rawValue: receive.currency.lowercased()) else { return DollarWords.dollars(receive.amount) }
        return Money.local(Int(Double(receive.amount) ?? 0), currency)
    }

    private func approve() async {
        working = true
        defer { working = false }
        do {
            let stamp = try await passkeys.stamp(draft.approval)
            result = try await model.api.approveSend(id: draft.sendId, stamp: stamp)
            await model.refresh()
        } catch PasskeyError.cancelled {
            problem = "You didn't approve it, so nothing moved."
        } catch {
            problem = "That didn't go through. Nothing left your balance."
        }
    }
}
