import SwiftUI

struct NairaTopUpView: View {
    @State var model: NairaTopUpModel
    let onDone: () -> Void
    @Environment(AppEnvironment.self) private var environment
    @State private var verifying = false
    /// Refunds go back to a bank in your own name, so the first top-up asks for it right here.
    @State private var addingBank = false

    private var dollarAPI: any DollarAPI { environment.dollarAPI ?? FixtureDollarAPI() }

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
        .fliqScreen()
        .task(id: model.stage) { await model.watch() }
    }

    private var amount: some View {
        VStack(alignment: .leading, spacing: 14) {
            AddNairaHeader()
                .padding(.top, 4)
            VStack(alignment: .leading, spacing: 2) {
                Text("You send").font(.system(size: 14)).foregroundStyle(Theme.textSecondary)
                Text("₦" + (model.text.isEmpty ? "0" : Money.grouped(Int(model.text) ?? 0)))
                    .font(.system(size: 46, weight: .bold))
                    .monospacedDigit()
                    .foregroundStyle(model.text.isEmpty ? Theme.textTertiary : model.isOverLimit ? Theme.warning : Theme.textPrimary)
                    .contentTransition(.numericText())
                    .lineLimit(1)
                    .minimumScaleFactor(0.5)
                    .animation(.snappy(duration: 0.2), value: model.text)
            }
            HStack(spacing: 8) {
                ForEach(NairaTopUpModel.quickAmounts, id: \.self) { value in
                    Button(value >= 1_000_000 ? "₦\(value / 1_000_000)m" : "₦\(value / 1_000)k") { model.pick(value) }
                        .font(.system(size: 14, weight: .semibold))
                        .frame(maxWidth: .infinity)
                        .frame(height: 36)
                        .background(Int(model.text) == value ? Color.white.opacity(0.18) : Theme.surface, in: Capsule())
                        .buttonStyle(.pressable(scale: 0.96))
                        .accessibilityLabel(Money.local(value, .ngn))
                }
            }
            DetailCard {
                DetailRow("You get", youGet)
                DetailRow(label: "One top-up") {
                    Text(model.isOverLimit ? "Over ₦5,000,000" : "Up to ₦5,000,000")
                        .foregroundStyle(model.isOverLimit ? Theme.warning : Theme.textPrimary)
                }
                DetailRow("Identity", model.needsIdentity ? "Asked once, next" : "Verified")
                DetailRow(label: "Refunds to", isLast: true) {
                    if let own = environment.accounts.own {
                        Text("\(own.institution) •••\(own.number.suffix(4))")
                    } else {
                        Button { addingBank = true } label: {
                            Label("Add your bank", systemImage: "plus.circle.fill")
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(Color(hex: 0x8FB4FF))
                        }
                    }
                }
            }
            if let note = model.problem {
                HStack(alignment: .top, spacing: 10) {
                    Icon("exclamationmark.circle", size: 16).foregroundStyle(Theme.warning)
                    Text(note).font(.system(size: 14)).foregroundStyle(Theme.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.warning.opacity(0.1), in: RoundedRectangle(cornerRadius: 14))
            }
            Spacer(minLength: 0)
            AmountKeypad(text: model.text) { model.type($0) }
            Button { next() } label: {
                HStack(spacing: 10) {
                    if model.isWorking { ProgressView().tint(.black) }
                    Text(buttonTitle)
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(PrimaryButtonStyle(filled: true))
            .disabled(model.naira == nil)
            .allowsHitTesting(!model.isWorking)
            .sensoryFeedback(.impact(weight: .light), trigger: model.isWorking) { _, working in working }
        }
        .sheet(isPresented: $addingBank) {
            NavigationStack {
                AddAccountView(api: environment.api, nigeriaOnly: true, title: "Your bank") { account in
                    if environment.accounts.own == nil { environment.accounts.setOwn(account) } else { environment.accounts.makeOwn(account) }
                    addingBank = false
                }
                .sheetToolbar { addingBank = false }
            }
            .presentationDragIndicator(.visible)
            .presentationCornerRadius(32)
            .presentationBackground(Color(hex: 0x161616))
        }
        .sheet(isPresented: $verifying) {
            VerifyIdentitySheet(api: dollarAPI) { name in
                environment.kycSaved(name: name)
                model.identitySaved()
            }
            .presentationDragIndicator(.visible)
            .presentationCornerRadius(32)
            .presentationBackground(Color(hex: 0x161616))
            .onDisappear { if !model.needsIdentity { Task { await model.start() } } }
        }
    }

    private var youGet: String {
        if model.text.isEmpty || model.isOverLimit { return "$0.00" }
        guard let dollars = model.dollarsEstimate else { return "Checking the rate" }
        return "About " + dollars.formatted(.currency(code: "USD").locale(Locale(identifier: "en_US")))
    }

    private var buttonTitle: String {
        if model.isWorking { return "Getting bank details" }
        if model.isOverLimit { return "₦5,000,000 at most per top-up" }
        guard let naira = model.naira else { return "Enter an amount" }
        if environment.accounts.own == nil { return "Add your bank to continue" }
        return model.needsIdentity ? "Verify, then add \(Money.local(naira, .ngn))" : "Get bank details"
    }

    private func next() {
        if environment.accounts.own == nil { return addingBank = true }
        if model.needsIdentity { verifying = true } else { Task { await model.start() } }
    }

    private func paying(_ topUp: BankTopUp) -> some View {
        TopUpPayingView(topUp: topUp, requested: model.naira, payerName: environment.verifiedName, onDone: onDone)
    }

    private func finished(_ topUp: BankTopUp) -> some View {
        let delivered = topUp.state == .delivered
        let (title, detail): (String, String) = switch topUp.state {
        case .delivered: ("\(DollarWords.dollars(topUp.usd)) added", "It is in your balance now.")
        case .refunded: (
            "Your naira was sent back",
            "It went back to the account you paid from. Top-ups are only accepted from a bank account in your own name, for the exact amount shown. Try again from one of yours."
        )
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
            Button("Done", action: onDone).buttonStyle(PrimaryButtonStyle(capsule: true, glass: true))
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
                IdentityFields(identity: $model.identity)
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
}

/// What this screen is for, in one look: naira from any Nigerian bank, landing as dollars.
private struct AddNairaHeader: View {
    var body: some View {
        HStack(alignment: .center, spacing: 14) {
            VStack(alignment: .leading, spacing: 6) {
                Text("Add naira").font(.system(size: 26, weight: .bold))
                Text("Pay from any Nigerian bank. It lands as dollars in your balance.")
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
            ZStack(alignment: .bottomTrailing) {
                NigeriaFlag(size: 46)
                Icon("dollarsign", size: 16)
                    .foregroundStyle(.black)
                    .frame(width: 26, height: 26)
                    .background(Theme.confirmed, in: Circle())
                    .offset(x: 6, y: 6)
            }
            .padding(.trailing, 6)
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background {
            RoundedRectangle(cornerRadius: 24, style: .continuous).fill(Theme.surface)
                .overlay(
                    RadialGradient(colors: [Theme.confirmed.opacity(0.35), .clear], center: .topTrailing, startRadius: 0, endRadius: 220)
                        .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
                )
        }
        .overlay(RoundedRectangle(cornerRadius: 24, style: .continuous).strokeBorder(Color.white.opacity(0.06)))
    }
}
