import SwiftUI

/// A currency a recipient can be paid in. The live ones carry a `country` or go to a NEAR wallet; the rest show as soon.
struct PayoutCurrency: Identifiable, Hashable {
    let code: String
    let name: String
    let symbol: String
    let flag: String
    var country: Country?
    var toNearWallet = false

    var id: String { code }
    var isLive: Bool { country != nil || toNearWallet }

    static let live = [
        PayoutCurrency(code: "NGN", name: "Naira", symbol: "₦", flag: "🇳🇬", country: .ng),
        PayoutCurrency(code: "KES", name: "Kenyan Shilling", symbol: "KSh", flag: "🇰🇪", country: .ke),
        // Paycrest pays these out today (checked on its rates API, 17 Dec 2026). Ghana and Zambia are listed by
        // Paycrest but no partner takes them yet, so they stay soon.
        PayoutCurrency(code: "UGX", name: "Ugandan Shilling", symbol: "USh", flag: "🇺🇬", country: .ug),
        PayoutCurrency(code: "TZS", name: "Tanzanian Shilling", symbol: "TSh", flag: "🇹🇿", country: .tz),
        PayoutCurrency(code: "RWF", name: "Rwandan Franc", symbol: "FRw", flag: "🇷🇼", country: .rw),
    ]

    static let stablecoins = [
        PayoutCurrency(code: "USDC", name: "USD Coin, to a NEAR wallet", symbol: "$", flag: "", toNearWallet: true),
    ]

    static let soon = [
        PayoutCurrency(code: "BRL", name: "Brazilian Real", symbol: "R$", flag: "🇧🇷"),
        PayoutCurrency(code: "GBP", name: "British Pound", symbol: "£", flag: "🇬🇧"),
        PayoutCurrency(code: "XOF", name: "CFA Franc BCEAO", symbol: "CFA", flag: "🇸🇳"),
        PayoutCurrency(code: "XAF", name: "CFA Franc BEAC", symbol: "FCFA", flag: "🇨🇲"),
        PayoutCurrency(code: "EGP", name: "Egyptian Pound", symbol: "E£", flag: "🇪🇬"),
        PayoutCurrency(code: "EUR", name: "Euro", symbol: "€", flag: "🇪🇺"),
        PayoutCurrency(code: "GHS", name: "Ghanaian Cedi", symbol: "GH₵", flag: "🇬🇭"),
        PayoutCurrency(code: "INR", name: "Indian Rupee", symbol: "₹", flag: "🇮🇳"),
        PayoutCurrency(code: "IDR", name: "Indonesian Rupiah", symbol: "Rp", flag: "🇮🇩"),
        PayoutCurrency(code: "MXN", name: "Mexican Peso", symbol: "MX$", flag: "🇲🇽"),
        PayoutCurrency(code: "PHP", name: "Philippine Peso", symbol: "₱", flag: "🇵🇭"),
        PayoutCurrency(code: "ZAR", name: "South African Rand", symbol: "R", flag: "🇿🇦"),
        PayoutCurrency(code: "USD", name: "US Dollar, to a US bank", symbol: "$", flag: "🇺🇸"),
        PayoutCurrency(code: "ZMW", name: "Zambian Kwacha", symbol: "ZK", flag: "🇿🇲"),
    ]
}

/// How a recipient in one country can be paid.
enum SendMethod: Hashable {
    case bank, mobileMoney, fliqName
}

// MARK: Currency

/// "What currency should they receive?": the corridors that work now on top, everything else marked soon.
struct RecipientCurrencyView: View {
    let onPick: (Country) -> Void
    var onWallet: (() -> Void)?
    /// Shared with the next screen so it zooms out of the tapped row.
    var zoom: Namespace.ID?
    @Environment(\.dismiss) private var dismiss
    @State private var search = ""
    @State private var shown = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                Text("What currency should they receive?")
                    .font(.system(size: 28, weight: .bold))
                    .tracking(-0.5)
                    .padding(.top, 4)
                SearchField(text: $search, prompt: "Search currency or country")
                    .padding(.top, 18)

                section("Available now", live, from: 0)
                section("Stablecoin", stablecoins, from: live.count)
                ForEach(letters, id: \.self) { letter in
                    section(letter, filtered(PayoutCurrency.soon).filter { $0.name.hasPrefix(letter) }, from: live.count + stablecoins.count + 1)
                }
                if live.isEmpty && letters.isEmpty && stablecoins.isEmpty {
                    Text("No currency matches \u{201C}\(search)\u{201D}")
                        .font(.system(size: 15))
                        .foregroundStyle(Theme.textSecondary)
                        .frame(maxWidth: .infinity)
                        .padding(.top, 40)
                }
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 32)
            .animation(.snappy(duration: 0.28), value: search)
        }
        .scrollIndicators(.hidden)
        .scrollDismissesKeyboard(.immediately)
        .onAppear { shown = true }
        .navigationBarTitleDisplayMode(.inline)
        .sheetToolbar { dismiss() }
    }

    private var live: [PayoutCurrency] { filtered(PayoutCurrency.live) }

    private var stablecoins: [PayoutCurrency] { onWallet == nil ? [] : filtered(PayoutCurrency.stablecoins) }

    private var letters: [String] {
        Array(Set(filtered(PayoutCurrency.soon).map { String($0.name.prefix(1)) })).sorted()
    }

    private func filtered(_ list: [PayoutCurrency]) -> [PayoutCurrency] {
        let query = search.trimmingCharacters(in: .whitespaces)
        guard !query.isEmpty else { return list }
        return list.filter { [$0.name, $0.code, $0.country?.name ?? ""].contains { $0.localizedCaseInsensitiveContains(query) } }
    }

    @ViewBuilder
    private func section(_ title: String, _ items: [PayoutCurrency], from start: Int) -> some View {
        if !items.isEmpty {
            Text(title)
                .font(.system(size: 14, weight: .medium))
                .foregroundStyle(Theme.textSecondary)
                .padding(.top, 26)
                .padding(.bottom, 8)
                .fliqRiseIn(shown, index: start)
            VStack(spacing: 0) {
                ForEach(Array(items.enumerated()), id: \.element) { index, currency in
                    Button { pick(currency) } label: {
                        row(currency, isLast: index == items.count - 1)
                    }
                    .buttonStyle(.pressable(scale: 0.97))
                    .disabled(!currency.isLive)
                    .accessibilityIdentifier(currency.code)
                    .fliqZoomSource(currency.country?.rawValue ?? currency.code, in: zoom)
                    .fliqRiseIn(shown, index: start + index + 1)
                    .transition(.opacity.combined(with: .scale(scale: 0.96)))
                }
            }
            .fliqGlass(RoundedRectangle(cornerRadius: 20, style: .continuous))
        }
    }

    private func pick(_ currency: PayoutCurrency) {
        if let country = currency.country { onPick(country) } else if currency.toNearWallet { onWallet?() }
    }

    private func row(_ currency: PayoutCurrency, isLast: Bool) -> some View {
        HStack(spacing: 14) {
            Group {
                if currency.flag.isEmpty {
                    TokenLogo(token: currency.code, size: 40)
                } else {
                    Text(currency.flag).font(.system(size: 54)).frame(width: 40, height: 40).clipShape(Circle())
                }
            }
            .opacity(currency.isLive ? 1 : 0.55)
            VStack(alignment: .leading, spacing: 3) {
                Text(currency.name).font(.system(size: 17, weight: .semibold))
                Text("\(currency.code) (\(currency.symbol))").font(.system(size: 14)).foregroundStyle(Theme.textSecondary)
            }
            .opacity(currency.isLive ? 1 : 0.55)
            Spacer()
            if currency.isLive {
                Icon("chevron.right", size: 17).foregroundStyle(Theme.textTertiary)
            } else {
                Text("Soon")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(Theme.textSecondary)
                    .padding(.horizontal, 9)
                    .frame(height: 24)
                    .background(Color.white.opacity(0.08), in: Capsule())
            }
        }
        .foregroundStyle(Theme.textPrimary)
        .padding(.horizontal, 16)
        .padding(.vertical, 13)
        .contentShape(Rectangle())
        .overlay(alignment: .bottom) {
            if !isLast { Rectangle().fill(Color.white.opacity(0.06)).frame(height: 1).padding(.leading, 70) }
        }
    }
}

// MARK: Method

/// "How do you want to send NGN?"
struct SendMethodView: View {
    let country: Country
    let onPick: (SendMethod) -> Void

    /// Ways to pay an account in a country. A fliq name isn't one: it lives under Username on Send.
    static func methods(for country: Country) -> [SendMethod] {
        switch country {
        case .ng: [.bank]
        case .ke, .gh, .tz: [.bank, .mobileMoney]
        case .ug, .rw, .zm: [.mobileMoney]
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Bank or mobile money?")
                .font(.system(size: 28, weight: .bold))
                .tracking(-0.5)
                .padding(.top, 4)
            VStack(spacing: 6) {
                option(.bank, symbol: "building.columns.fill", title: "Bank account", detail: "Any bank in \(country.name)")
                if Self.methods(for: country).contains(.mobileMoney) {
                    option(.mobileMoney, symbol: "iphone", title: "Mobile money", detail: "M-Pesa or Airtel Money, lands in seconds")
                }
            }
            .padding(.top, 26)
            Spacer()
        }
        .padding(.horizontal, 20)
        .navigationBarTitleDisplayMode(.inline)
    }

    private func option(_ method: SendMethod, symbol: String, title: String, detail: String) -> some View {
        Button { onPick(method) } label: {
            HStack(alignment: .top, spacing: 16) {
                Icon(symbol, size: 23)
                    .foregroundStyle(Color(hex: 0x8FB4FF))
                    .frame(width: 48, height: 48)
                    .background(Color(hex: 0x8FB4FF).opacity(0.14), in: Circle())
                VStack(alignment: .leading, spacing: 4) {
                    Text(title).font(.system(size: 17, weight: .semibold))
                    Text(detail).font(.system(size: 15)).foregroundStyle(Theme.textSecondary).fixedSize(horizontal: false, vertical: true)
                }
                .padding(.top, 3)
                Spacer(minLength: 0)
                Icon("chevron.right", size: 17).foregroundStyle(Theme.textTertiary).padding(.top, 16)
            }
            .foregroundStyle(Theme.textPrimary)
            .padding(.vertical, 14)
            .contentShape(Rectangle())
        }
        .buttonStyle(.pressable(scale: 0.98))
        .accessibilityIdentifier(title)
    }
}

// MARK: Who

/// "Who are you sending to?": a bank or mobile money account, confirmed by the provider before Continue.
struct RecipientFormView: View {
    let country: Country
    let method: SendMethod
    let onContinue: (VerifiedAccount, Bool) -> Void
    @Environment(AppEnvironment.self) private var environment
    @State private var entry: AccountEntry?
    @State private var save = false
    @State private var choosingProvider = false
    @State private var shakes = 0
    @FocusState private var numberFocused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    hero
                    Text("Who are you sending to?").font(.system(size: 28, weight: .bold)).tracking(-0.5)
                        .padding(.top, 18)
                    Text("We check the account with the \(method == .bank ? "bank" : "provider") before you pay.")
                        .font(.system(size: 15))
                        .foregroundStyle(Theme.textSecondary)
                        .padding(.top, 6)
                    if let entry { fields(entry) }
                }
                .padding(.top, 4)
            }
            .scrollIndicators(.hidden)
            .scrollDismissesKeyboard(.interactively)

            Toggle("Save this recipient", isOn: $save)
                .tint(Theme.confirmed)
                .font(.system(size: 16))
                .padding(.vertical, 8)
            Button("Continue") {
                if let verified = entry?.verified { onContinue(verified, save) }
            }
            .buttonStyle(PrimaryButtonStyle(filled: true))
            .disabled(entry?.verified == nil)
            .animation(.spring(response: 0.35, dampingFraction: 0.8), value: entry?.verified)
            .padding(.bottom, 12)
        }
        .padding(.horizontal, 20)
        .navigationBarTitleDisplayMode(.inline)
        .task {
            guard entry == nil else { return }
            let entry = AccountEntry(api: environment.api)
            self.entry = entry
            if entry.country == country { await entry.loadInstitutions() } else { await entry.choose(country) }
            pickFirstProvider(entry)
            // Straight to typing when the provider is already settled, as Wise and Revolut do.
            if providers(entry).count == 1 || method == .bank { numberFocused = true }
        }
        .sheet(isPresented: $choosingProvider) {
            if let entry {
                ProviderPicker(entry: entry, providers: providers(entry), title: method == .bank ? "Choose bank" : "Choose provider")
                    .presentationDetents([.medium, .large])
                    .presentationBackground(Color(hex: 0x161616))
            }
        }
        .onChange(of: choosingProvider) { _, open in if !open, entry?.isComplete == false { numberFocused = true } }
    }

    /// The country it lands in, as a glass pill: the flag the person just tapped grows into this.
    private var hero: some View {
        HStack(spacing: 10) {
            CountryFlag(country: country, size: 30)
            VStack(alignment: .leading, spacing: 1) {
                Text(country.name).font(.system(size: 16, weight: .semibold))
                Text("\(country.currency.rawValue.uppercased()) · \(method == .bank ? "Bank account" : "Mobile money")")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.textSecondary)
            }
        }
        .padding(.leading, 8)
        .padding(.trailing, 16)
        .padding(.vertical, 8)
        .fliqGlass(Capsule())
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder
    private func fields(_ entry: AccountEntry) -> some View {
        @Bindable var entry = entry
        let chosen = providers(entry).contains(entry.institution)

        label(method == .bank ? "Bank" : "Mobile money provider")
        Button { choosingProvider = true } label: {
            HStack(spacing: 12) {
                // Before a choice there is no logo to show: a placeholder bank's would read as already picked.
                if chosen {
                    InstitutionLogo(logoKey: entry.institution.logoKey, name: entry.institution.name, size: 30)
                        .transition(.scale(scale: 0.6).combined(with: .opacity))
                } else {
                    Icon(method == .bank ? "building.columns" : "iphone", size: 18)
                        .foregroundStyle(Theme.textSecondary)
                        .frame(width: 30, height: 30)
                }
                Text(chosen ? entry.institution.name : "Choose")
                    .font(.system(size: 17))
                    .contentTransition(.interpolate)
                Spacer()
                Icon("chevron.down", size: 15).foregroundStyle(Theme.textTertiary)
            }
            .foregroundStyle(Theme.textPrimary)
            .padding(.horizontal, 16)
            .frame(height: 58)
            .contentShape(Rectangle())
            .fliqGlass(RoundedRectangle(cornerRadius: 18, style: .continuous))
        }
        .buttonStyle(.pressable(scale: 0.98))
        .animation(.spring(response: 0.35, dampingFraction: 0.75), value: entry.institution)
        .accessibilityLabel("Bank: \(entry.institution.name)")

        label(method == .bank ? "Account number" : "Phone number")
        HStack {
            TextField("", text: $entry.number, prompt: Text(method == .bank ? "Enter account number" : "07XX XXX XXX").foregroundStyle(Theme.textTertiary))
                .keyboardType(.numberPad)
                .focused($numberFocused)
                .font(.system(size: 20, weight: .semibold).monospacedDigit())
                .accessibilityLabel(method == .bank ? "Account number" : "Phone number")
            Group {
                if entry.isVerifying {
                    ProgressView().controlSize(.small)
                } else if entry.verified != nil {
                    Image(systemName: "checkmark.circle.fill")
                        .font(.system(size: 20))
                        .foregroundStyle(Theme.confirmed)
                        .transition(.scale(scale: 0.3).combined(with: .opacity))
                } else {
                    Text("\(entry.number.count)/\(entry.maxLength)")
                        .font(.system(size: 13).monospacedDigit())
                        .foregroundStyle(Theme.textTertiary)
                        .contentTransition(.numericText())
                }
            }
            .frame(minWidth: 36, alignment: .trailing)
        }
        .padding(.horizontal, 16)
        .frame(height: 60)
        .fliqGlass(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .strokeBorder(fieldStroke(entry), lineWidth: 1.5)
        )
        .modifier(Shake(animatableData: CGFloat(shakes)))
        .animation(.spring(response: 0.3, dampingFraction: 0.8), value: numberFocused)
        .animation(.spring(response: 0.35, dampingFraction: 0.7), value: entry.verified)
        .animation(.easeOut(duration: 0.2), value: entry.isVerifying)
        .onChange(of: entry.number) {
            entry.number = String(entry.number.filter(\.isNumber).prefix(entry.maxLength))
            if entry.checksOnLastDigit { numberFocused = false }
        }
        .onChange(of: entry.errorMessage) { _, message in
            guard message != nil else { return }
            withAnimation(.linear(duration: 0.4)) { shakes += 1 }
        }
        .sensoryFeedback(.error, trigger: shakes)
        .sensoryFeedback(.success, trigger: entry.verified) { _, now in now != nil }
        .task(id: "\(entry.institution.code)-\(entry.number)") {
            guard entry.isComplete, entry.verified == nil else { return }
            if !entry.checksOnLastDigit { try? await Task.sleep(for: .milliseconds(800)) }
            guard !Task.isCancelled else { return }
            await entry.verify()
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
                    Text("Checking with \(entry.institution.name)")
                }
                .font(.system(size: 14))
                .foregroundStyle(Theme.textSecondary)
                .transition(.opacity)
            } else if let message = entry.errorMessage {
                Text(message)
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.warning)
                    .transition(.opacity.combined(with: .offset(y: -4)))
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

/// A searchable list of banks or mobile money providers, with their logos.
private struct ProviderPicker: View {
    @Bindable var entry: AccountEntry
    let providers: [Institution]
    let title: String
    @Environment(\.dismiss) private var dismiss
    @State private var search = ""

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                SearchField(text: $search, prompt: "Search")
                    .padding(.horizontal, 20)
                    .padding(.bottom, 8)
                List(shown, id: \.self) { institution in
                    Button {
                        entry.institution = institution
                        dismiss()
                    } label: {
                        HStack(spacing: 14) {
                            InstitutionLogo(logoKey: institution.logoKey, name: institution.name, size: 32)
                            Text(institution.name).font(.system(size: 16))
                            Spacer()
                            if institution == entry.institution {
                                Icon("checkmark", size: 17).foregroundStyle(Theme.confirmed)
                            }
                        }
                        .foregroundStyle(Theme.textPrimary)
                    }
                    .listRowBackground(Color.clear)
                }
                .listStyle(.plain)
                .scrollContentBackground(.hidden)
            }
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .sheetToolbar { dismiss() }
        }
        .tint(Theme.textPrimary)
    }

    private var shown: [Institution] {
        let query = search.trimmingCharacters(in: .whitespaces)
        return query.isEmpty ? providers : providers.filter { $0.name.localizedCaseInsensitiveContains(query) }
    }
}

/// A rounded search box with a clear button.
struct SearchField: View {
    @Binding var text: String
    let prompt: String

    var body: some View {
        HStack(spacing: 10) {
            Icon("magnifyingglass", size: 18).foregroundStyle(Theme.textTertiary)
            TextField("", text: $text, prompt: Text(prompt).foregroundStyle(Theme.textTertiary))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .accessibilityLabel("Search")
            if !text.isEmpty {
                Button { text = "" } label: { Icon("xmark.circle.fill", size: 18).foregroundStyle(Theme.textTertiary) }
                    .accessibilityLabel("Clear search")
            }
        }
        .font(.system(size: 16))
        .padding(.horizontal, 14)
        .frame(height: 50)
        .fliqGlass(RoundedRectangle(cornerRadius: 14))
    }
}
