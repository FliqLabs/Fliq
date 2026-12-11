import SwiftUI

/// Send to a fliq person, or cash out to a saved bank: who, how much, review, Face ID. The server builds the
/// payment; the passkey only signs what the review showed.
struct DollarSendView: View {
    enum Mode { case person, bank }

    let model: DollarModel
    let mode: Mode
    let banks: [VerifiedAccount]
    @Environment(\.dismiss) private var dismiss
    @State private var passkeys = PasskeyAuthenticator()
    @State private var handle = ""
    @State private var bank: VerifiedAccount?
    @State private var text = ""
    @State private var draft: DollarSendDraft?
    @State private var result: DollarSendResult?
    @State private var problem: String?
    @State private var working = false

    private var amount: TokenAmount? { TokenAmount(decimalString: text).flatMap { $0 > .zero ? $0 : nil } }
    private var tooMuch: Bool { amount.map { $0 > model.available } ?? false }

    private var recipient: DollarRecipient? {
        switch mode {
        case .person:
            let name = handle.trimmingCharacters(in: .whitespaces).trimmingCharacters(in: CharacterSet(charactersIn: "@"))
            return name.isEmpty ? nil : .person(name)
        case .bank:
            return bank?.recipientId.map { .bank(recipientId: $0) }
        }
    }

    var body: some View {
        VStack(spacing: 16) {
            if let result { done(result) } else if let draft { review(draft) } else { compose }
        }
        .fliqScreen(mode == .person ? "Send" : "Cash out")
        .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
    }

    @ViewBuilder private var compose: some View {
        switch mode {
        case .person:
            TextField("Name, @handle or email", text: $handle)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .padding(16)
                .background(Theme.field, in: RoundedRectangle(cornerRadius: 14))
                .padding(.top, 16)
        case .bank:
            bankPicker.padding(.top, 16)
        }
        HeroAmount(symbol: "$", value: text.isEmpty ? "0" : text)
        if tooMuch { Text("That's more than you have.").font(.system(size: 14)).foregroundStyle(Theme.warning) }
        if let problem { Text(problem).font(.system(size: 14)).foregroundStyle(Theme.warning) }
        Spacer()
        AmountKeypad(text: text) { typed in
            text = AmountTyping.clean(typed, previous: text)
            return text
        }
        Button("Review") { Task { await prepare() } }
            .buttonStyle(PrimaryButtonStyle(filled: true))
            .disabled(recipient == nil || amount == nil || tooMuch || working)
    }

    @ViewBuilder private var bankPicker: some View {
        let usable = banks.filter { $0.recipientId != nil }
        if usable.isEmpty {
            Text("Add a bank account in Settings first, then cash out to it here.")
                .font(.system(size: 15))
                .foregroundStyle(Theme.textMuted)
        } else {
            Menu {
                ForEach(usable, id: \.self) { account in
                    Button("\(account.accountName) · \(account.bank)") { bank = account }
                }
            } label: {
                HStack {
                    Text(bank.map { "\($0.accountName) · \($0.bank)" } ?? "Choose a bank account")
                    Spacer()
                    Icon("chevron.down", size: 16)
                }
                .padding(16)
                .background(Theme.field, in: RoundedRectangle(cornerRadius: 14))
            }
            .foregroundStyle(Theme.textPrimary)
        }
    }

    private func review(_ draft: DollarSendDraft) -> some View {
        VStack(spacing: 16) {
            Text("To \(draft.toName)").font(.system(size: 20, weight: .semibold)).padding(.top, 24)
            DetailCard {
                DetailRow("You send", DollarWords.dollars(draft.usd))
                DetailRow("Fee", (TokenAmount(decimalString: draft.feeUsd) ?? .zero) > .zero ? DollarWords.dollars(draft.feeUsd) : "Free")
                DetailRow("They get", received(draft.receive), isLast: true)
            }
            if let problem { Text(problem).font(.system(size: 14)).foregroundStyle(Theme.warning) }
            Spacer()
            Button("Confirm with Face ID") { Task { await approve(draft) } }
                .buttonStyle(PrimaryButtonStyle(filled: true))
                .disabled(working)
        }
    }

    private func done(_ result: DollarSendResult) -> some View {
        VStack(spacing: 12) {
            Icon(result.state == .failed ? "xmark.circle" : "checkmark.circle", size: 56)
                .foregroundStyle(result.state == .failed ? Theme.warning : Theme.confirmed)
                .padding(.top, 48)
            Text(result.state == .failed ? "It didn't go through" : "Sent")
                .font(.system(size: 22, weight: .semibold))
            Text(doneDetail(result.state))
                .font(.system(size: 15))
                .foregroundStyle(Theme.textSecondary)
                .multilineTextAlignment(.center)
            Spacer()
            Button("Done") { dismiss() }.buttonStyle(PrimaryButtonStyle(filled: true))
        }
    }

    private func doneDetail(_ state: DollarSendResult.State) -> String {
        if state == .failed { return "Nothing left your balance." }
        return mode == .bank ? "The bank usually shows it in under a minute." : "It's already in their balance."
    }

    private func received(_ receive: DollarSendDraft.Receive) -> String {
        guard let currency = Currency(rawValue: receive.currency.lowercased()) else { return DollarWords.dollars(receive.amount) }
        return Money.local(Int(Double(receive.amount) ?? 0), currency)
    }

    private func prepare() async {
        guard let recipient, let amount else { return }
        working = true
        defer { working = false }
        do {
            draft = try await model.api.draftSend(to: recipient, usd: amount)
            problem = nil
        } catch {
            problem = mode == .person ? "No one on fliq by that name yet." : "We couldn't set this up just now. Try again."
        }
    }

    private func approve(_ draft: DollarSendDraft) async {
        working = true
        defer { working = false }
        do {
            let stamp = try await passkeys.stamp(draft.approval)
            result = try await model.api.approveSend(id: draft.sendId, stamp: stamp)
        } catch PasskeyError.cancelled {
            problem = "You didn't approve it, so nothing moved."
        } catch {
            problem = "That didn't go through. Nothing left your balance."
        }
    }
}
