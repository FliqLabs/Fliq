import SwiftUI

/// The account number first, then the bank finds itself: the likeliest banks are asked at once and the one that knows
/// the account appears with the name on it, as OPay and Moniepoint do. Shared by Send, Add account and onboarding.
struct FindAccountFields: View {
    let entry: AccountEntry
    let country: Country
    let method: SendMethod
    var autoFocus = true
    @State private var choosingProvider = false
    @State private var shakes = 0
    @FocusState private var numberFocused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 0) { fields(entry) }
            .onAppear {
                pickFirstProvider(entry)
                if autoFocus { numberFocused = true }
            }
            .onChange(of: entry.institutions) { pickFirstProvider(entry) }
            .sheet(isPresented: $choosingProvider) {
                ProviderPicker(entry: entry, providers: providers(entry), title: method == .bank ? "Choose bank" : "Choose provider")
                    .presentationDetents([.medium, .large])
                    .presentationBackground(Color(hex: 0x161616))
            }
            .onChange(of: choosingProvider) { _, open in
                guard !open else { return }
                if !entry.isComplete { numberFocused = true } else if entry.verified == nil { Task { await entry.verify() } }
            }
    }

    @ViewBuilder
    private func fields(_ entry: AccountEntry) -> some View {
        @Bindable var entry = entry

        label(method == .bank ? "Account number" : "Phone number")
        HStack {
            TextField("", text: $entry.number, prompt: Text(method == .bank ? "0000000000" : "07XX XXX XXX").foregroundStyle(Theme.textTertiary))
                .keyboardType(.numberPad)
                .focused($numberFocused)
                .font(.system(size: 22, weight: .semibold).monospacedDigit())
                .accessibilityLabel(method == .bank ? "Account number" : "Phone number")
            Group {
                if entry.number.isEmpty {
                    PasteButton(payloadType: String.self) { strings in
                        guard let text = strings.first else { return }
                        Task { @MainActor in entry.number = String(text.filter(\.isNumber).prefix(entry.maxLength)) }
                    }
                    .labelStyle(.titleOnly)
                    .buttonBorderShape(.capsule)
                    .controlSize(.small)
                    .tint(Color.white.opacity(0.16))
                    .transition(.opacity)
                } else if entry.verified != nil {
                    Image(systemName: "checkmark.circle.fill")
                        .font(.system(size: 20))
                        .foregroundStyle(Theme.confirmed)
                        .transition(.scale(scale: 0.3).combined(with: .opacity))
                } else if entry.isVerifying {
                    ProgressView().controlSize(.small)
                } else {
                    Button { entry.number = "" } label: {
                        Image(systemName: "xmark.circle.fill").font(.system(size: 18)).foregroundStyle(Theme.textTertiary)
                    }
                    .accessibilityLabel("Clear")
                }
            }
            .frame(minWidth: 36, alignment: .trailing)
        }
        .padding(.horizontal, 16)
        .frame(height: 62)
        .fliqGlass(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .strokeBorder(fieldStroke(entry), lineWidth: 1.5)
        )
        .modifier(Shake(animatableData: CGFloat(shakes)))
        .animation(.spring(response: 0.3, dampingFraction: 0.8), value: numberFocused)
        .animation(.spring(response: 0.35, dampingFraction: 0.7), value: entry.verified)
        .animation(.easeOut(duration: 0.2), value: entry.isVerifying)
        .animation(.easeOut(duration: 0.2), value: entry.number.isEmpty)
        .onChange(of: entry.number) {
            let clean = String(entry.number.filter(\.isNumber).prefix(entry.maxLength))
            if clean != entry.number { entry.number = clean }
            if entry.checksOnLastDigit { numberFocused = false }
        }
        .onChange(of: entry.errorMessage) { _, message in
            guard message != nil else { return }
            withAnimation(.linear(duration: 0.4)) { shakes += 1 }
        }
        .sensoryFeedback(.error, trigger: shakes)
        .sensoryFeedback(.success, trigger: entry.verified) { _, now in now != nil }
        // The number is in: ask the likeliest banks at once, so the bank and the name just appear.
        .task(id: entry.number) {
            guard entry.isComplete, entry.verified == nil else { return }
            if !entry.checksOnLastDigit { try? await Task.sleep(for: .milliseconds(700)) }
            guard !Task.isCancelled, AccountGuess.isConfident(entry.number, country: country, method: method) else { return }
            await entry.detect(among: Array(guesses(entry).prefix(AccountGuess.tries)))
        }

        if entry.isComplete {
            bankSection(entry)
                .transition(.opacity.combined(with: .offset(y: -6)))
        }

        ZStack(alignment: .topLeading) {
            if let verified = entry.verified {
                recipientCard(verified, entry: entry)
                    .transition(.asymmetric(
                        insertion: .scale(scale: 0.92, anchor: .top).combined(with: .opacity).combined(with: .offset(y: -8)),
                        removal: .opacity
                    ))
            } else if entry.isVerifying {
                HStack(spacing: 8) {
                    ProgressView().controlSize(.mini)
                    Text(checkingLine(entry))
                }
                .font(.system(size: 14))
                .foregroundStyle(Theme.textSecondary)
                .transition(.opacity)
            } else if let message = entry.errorMessage {
                Text(message)
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.warning)
                    .transition(.opacity.combined(with: .offset(y: -4)))
            } else if entry.isComplete, !entry.ruledOut.isEmpty {
                Text("Not found at \(entry.ruledOut.map(\.name).sorted().joined(separator: ", ")). Pick the \(method == .bank ? "bank" : "network").")
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.textSecondary)
                    .transition(.opacity)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.top, 12)
        .animation(.spring(response: 0.42, dampingFraction: 0.78), value: entry.verified)
        .animation(.easeOut(duration: 0.2), value: entry.isVerifying)
        .animation(.easeOut(duration: 0.2), value: entry.errorMessage)

        IconLabel("Check the details. A payout to the wrong account can't be pulled back.", icon: "exclamationmark.shield.fill")
            .font(.system(size: 13))
            .foregroundStyle(Theme.textSecondary)
            .padding(.top, 18)
    }

    /// The bank: found on its own, or a few likely ones to tap, as OPay shows them.
    @ViewBuilder
    private func bankSection(_ entry: AccountEntry) -> some View {
        label(method == .bank ? "Bank" : "Network")
        if entry.verified != nil {
            HStack(spacing: 12) {
                InstitutionLogo(logoKey: entry.institution.logoKey, name: entry.institution.name, size: 30)
                Text(entry.institution.name).font(.system(size: 17, weight: .medium))
                Spacer()
                Button("Change") { choosingProvider = true }
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Color(hex: 0x8FB4FF))
            }
            .padding(.horizontal, 16)
            .frame(height: 58)
            .fliqGlass(RoundedRectangle(cornerRadius: 18, style: .continuous))
            .transition(.opacity)
        } else {
            let shown = entry.isVerifying ? entry.asking : Array(guesses(entry).filter { !entry.ruledOut.contains($0) }.prefix(3))
            FlowChips {
                ForEach(shown, id: \.self) { bank in
                    Button {
                        entry.institution = bank
                        Task { await entry.verify() }
                    } label: {
                        HStack(spacing: 8) {
                            InstitutionLogo(logoKey: bank.logoKey, name: bank.name, size: 22)
                            Text(bank.name).font(.system(size: 15, weight: .medium)).lineLimit(1)
                        }
                        .padding(.leading, 6)
                        .padding(.trailing, 14)
                        .frame(height: 40)
                        .fliqGlass(Capsule(), interactive: true)
                        .opacity(entry.isVerifying ? 0.6 : 1)
                    }
                    .buttonStyle(.pressable(scale: 0.95))
                    .disabled(entry.isVerifying)
                    .accessibilityIdentifier("bank-\(bank.code)")
                }
                Button { choosingProvider = true } label: {
                    HStack(spacing: 6) {
                        Icon("magnifyingglass", size: 14)
                        Text(method == .bank ? "Other bank" : "Other network").font(.system(size: 15, weight: .medium))
                    }
                    .padding(.horizontal, 14)
                    .frame(height: 40)
                    .fliqGlass(Capsule(), interactive: true)
                }
                .buttonStyle(.pressable(scale: 0.95))
                .disabled(entry.isVerifying)
            }
            .foregroundStyle(Theme.textPrimary)
            .animation(.spring(response: 0.35, dampingFraction: 0.8), value: shown)
        }
    }

    private func guesses(_ entry: AccountEntry) -> [Institution] {
        AccountGuess.rank(entry.number, in: providers(entry), country: country, method: method)
    }

    private func checkingLine(_ entry: AccountEntry) -> String {
        if entry.asking.count > 1 { return "Finding the \(method == .bank ? "bank" : "network")" }
        return "Checking with \((entry.asking.first ?? entry.institution).name)"
    }

    /// Who the money goes to, as the bank names them: the moment the person knows it's right.
    private func recipientCard(_ verified: VerifiedAccount, entry: AccountEntry) -> some View {
        HStack(spacing: 14) {
            ZStack(alignment: .bottomTrailing) {
                Text(initials(verified.accountName))
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Theme.textPrimary)
                    .frame(width: 48, height: 48)
                    .background(Theme.confirmed.opacity(0.22), in: Circle())
                InstitutionLogo(logoKey: entry.institution.logoKey, name: entry.institution.name, size: 20)
                    .overlay(Circle().strokeBorder(Color.black, lineWidth: 2))
                    .offset(x: 4, y: 4)
            }
            VStack(alignment: .leading, spacing: 3) {
                Text(verified.accountName)
                    .font(.system(size: 17, weight: .semibold))
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                Text("\(verified.institution) · \(verified.number)")
                    .font(.system(size: 13).monospacedDigit())
                    .foregroundStyle(Theme.textSecondary)
                    .lineLimit(1)
            }
            Spacer(minLength: 0)
            Image(systemName: "checkmark.seal.fill")
                .font(.system(size: 22))
                .foregroundStyle(Theme.confirmed)
                .symbolEffect(.bounce, value: verified)
        }
        .padding(14)
        .fliqGlass(RoundedRectangle(cornerRadius: 20, style: .continuous), tint: Theme.confirmed.opacity(0.18))
    }

    private func fieldStroke(_ entry: AccountEntry) -> Color {
        if entry.verified != nil { return Theme.confirmed.opacity(0.9) }
        if entry.errorMessage != nil { return Theme.warning.opacity(0.8) }
        return numberFocused ? Color.white.opacity(0.45) : Color.clear
    }

    private func initials(_ name: String) -> String {
        name.split(separator: " ").prefix(2).compactMap(\.first).map(String.init).joined().uppercased()
    }

    private func label(_ text: String) -> some View {
        Text(text).font(.system(size: 15, weight: .medium)).padding(.top, 22).padding(.bottom, 8)
    }

    private func providers(_ entry: AccountEntry) -> [Institution] {
        entry.institutions.filter { method == .mobileMoney ? $0.type == .mobileMoney : $0.type == .bank }
    }

    private func pickFirstProvider(_ entry: AccountEntry) {
        if !providers(entry).contains(entry.institution), let first = providers(entry).first { entry.institution = first }
    }
}
