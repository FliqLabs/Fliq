import SwiftUI

struct NairaTopUpView: View {
    @State var model: NairaTopUpModel
    let onDone: () -> Void

    var body: some View {
        VStack(spacing: 16) {
            switch model.stage {
            case .amount: amount
            case .identity: IdentityForm(model: model)
            case .paying: if let topUp = model.topUp { paying(topUp) }
            case .finished: if let topUp = model.topUp { finished(topUp) }
            }
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 12)
        .fliqScreen("Add money")
        .task(id: model.stage) { await model.watch() }
    }

    private var amount: some View {
        VStack(spacing: 16) {
            Text("How much naira are you adding?")
                .font(.system(size: 15))
                .foregroundStyle(Theme.textSecondary)
                .padding(.top, 24)
            HeroAmount(symbol: "₦", value: model.text.isEmpty ? "0" : Money.grouped(Int(model.text) ?? 0))
            Text("Pay from any Nigerian bank. Up to ₦50,000 at a time.")
                .font(.system(size: 13))
                .foregroundStyle(Theme.textMuted)
            if let note = model.problem ?? model.amountNote {
                Text(note).font(.system(size: 14)).foregroundStyle(Theme.warning).multilineTextAlignment(.center)
            }
            Spacer()
            AmountKeypad(text: model.text) { model.type($0) }
            Button("Show bank details") { Task { await model.start() } }
                .buttonStyle(PrimaryButtonStyle(filled: true))
                .disabled(model.naira == nil || model.isWorking)
        }
    }

    private func paying(_ topUp: BankTopUp) -> some View {
        let received = topUp.state == .paidIn
        return VStack(alignment: .leading, spacing: 16) {
            Text(received ? "Payment received" : "Send exactly \(Money.local(Int(Double(topUp.naira) ?? 0), .ngn)) to this account")
                .font(.system(size: 17, weight: .semibold))
                .padding(.top, 24)
            DetailCard {
                DetailRow("Bank", topUp.bankName)
                DetailRow("Account number", topUp.accountNumber)
                DetailRow("Account name", topUp.accountName)
                DetailRow("You get", DollarWords.dollars(topUp.usd))
                DetailRow("Pay by", topUp.payBy.formatted(date: .omitted, time: .shortened), isLast: true)
            }
            if !received {
                HStack(spacing: 10) {
                    Button("Copy account number") { UIPasteboard.general.string = topUp.accountNumber }
                        .buttonStyle(PrimaryButtonStyle())
                    Button("Copy amount") { UIPasteboard.general.string = String(Int(Double(topUp.naira) ?? 0)) }
                        .buttonStyle(PrimaryButtonStyle())
                }
            }
            Text(received ? "Your dollars are on the way. You can leave this screen." : "Transfer from your bank app. We add it as soon as it lands.")
                .font(.system(size: 14))
                .foregroundStyle(Theme.textMuted)
            Spacer()
            Button(received ? "Done" : "I've sent it", action: onDone)
                .buttonStyle(PrimaryButtonStyle(filled: true))
        }
    }

    private func finished(_ topUp: BankTopUp) -> some View {
        let delivered = topUp.state == .delivered
        let (title, detail): (String, String) = switch topUp.state {
        case .delivered: ("\(DollarWords.dollars(topUp.usd)) added", "It is in your balance now.")
        case .refunded: ("Money sent back", "We returned your naira to your bank account.")
        case .expired: ("This account expired", "Nothing was paid in. Start again when you are ready.")
        default: ("This top-up didn't go through", "If you paid, it will be sent back to your bank account.")
        }
        return VStack(spacing: 12) {
            Spacer()
            Icon(delivered ? "checkmark.circle.fill" : "exclamationmark.circle", size: 56)
                .foregroundStyle(delivered ? Theme.confirmed : Theme.warning)
            Text(title).font(.system(size: 24, weight: .bold))
            Text(detail).font(.system(size: 15)).foregroundStyle(Theme.textSecondary).multilineTextAlignment(.center)
            Spacer()
            Button("Done", action: onDone).buttonStyle(PrimaryButtonStyle(filled: true))
        }
    }
}

/// Asked once, before the first naira top-up. Use the name on the bank account.
private struct IdentityForm: View {
    @Bindable var model: NairaTopUpModel

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Text("Confirm who you are").font(.system(size: 22, weight: .bold)).padding(.top, 16)
                Text("Needed once to pay in naira. Use the name on your bank account.")
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.textSecondary)
                field {
                    TextField("Full name", text: $model.identity.fullName)
                        .textContentType(.name)
                        .textInputAutocapitalization(.words)
                }
                field {
                    DatePicker("Date of birth", selection: $model.identity.birthDate, in: ...Self.adultCutoff, displayedComponents: .date)
                }
                Picker("ID", selection: $model.identity.document) {
                    Text("BVN").tag(TopUpIdentity.Document.bvn)
                    Text("NIN").tag(TopUpIdentity.Document.nin)
                }
                .pickerStyle(.segmented)
                field {
                    TextField(model.identity.document == .bvn ? "11-digit BVN" : "11-digit NIN", text: $model.identity.number)
                        .keyboardType(.numberPad)
                        .onChange(of: model.identity.number) { _, typed in
                            let digits = String(typed.filter(\.isNumber).prefix(11))
                            if digits != typed { model.identity.number = digits }
                        }
                }
                if let problem = model.problem {
                    Text(problem).font(.system(size: 14)).foregroundStyle(Theme.warning)
                }
                Button("Continue") { Task { await model.confirmIdentity() } }
                    .buttonStyle(PrimaryButtonStyle(filled: true))
                    .disabled(!model.identity.isComplete || model.isWorking)
                    .padding(.top, 8)
                Button("Change amount") { model.backToAmount() }
                    .buttonStyle(PrimaryButtonStyle())
            }
        }
    }

    private static var adultCutoff: Date { Calendar.current.date(byAdding: .year, value: -18, to: .now) ?? .now }

    private func field<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        content()
            .font(.system(size: 16))
            .padding(.horizontal, 14)
            .frame(height: 50)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 14))
    }
}
