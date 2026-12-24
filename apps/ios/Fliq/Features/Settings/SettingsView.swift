import PhotosUI
import SwiftUI

struct SettingsView: View {
    @Environment(AppEnvironment.self) private var environment
    @State private var showingRates = false
    @State private var showingCustody = false
    @State private var showingPlus = false
    @State private var confirmingSignOut = false
    @State private var user: User?
    @State private var editingAvatar = false
    @State private var passkeys: [Passkey] = []
    @State private var devices: [DeviceSession] = []
    @State private var limits: Limits?
    @AppStorage(Appearance.storageKey) private var appearance: Appearance = .system
    @AppStorage(Festive.offKey) private var festiveOff = false

    private var profile: ProfileStore { environment.profile }

    var body: some View {
        ScrollView {
            VStack(spacing: 0) {
                profileCard.padding(.top, 20)

                SectionLabel(text: "Account").padding(.top, 24)
                group {
                    LinkRow(symbol: "building.columns", title: "Your bank account", value: ownAccountLabel) {
                        environment.router.push(.settingsAccounts)
                    } mark: {
                        if let own = environment.accounts.own {
                            InstitutionLogo(logoKey: own.logoKey ?? Institution.supported.first { $0.code == own.bank }?.logoKey, name: own.institution, size: 22)
                        }
                    }
                    InfoRow(symbol: "globe", title: "Home currency", value: homeCurrency.currency.rawValue.uppercased()) {
                        CountryFlag(country: homeCurrency, size: 20)
                    }
                    LinkRow(symbol: "bell", title: "Notifications", isLast: true) {
                        environment.router.push(.settingsNotifications)
                    }
                }

                SectionLabel(text: "Plan and friends").padding(.top, 24)
                group {
                    if let plan = environment.plan, plan.enabled {
                        LinkRow(symbol: "sparkles", symbolColor: Theme.caution, title: "fliq Plus", value: plan.settingsLabel) {
                            showingPlus = true
                        }
                    }
                    LinkRow(symbol: "person.fill", title: "Invite friends", value: inviteLabel, isLast: true) {
                        environment.router.push(.invite)
                    }
                }

                SectionLabel(text: "Limits").padding(.top, 24)
                group {
                    LinkRow(symbol: "asterisk", symbolColor: Color(hex: 0xE07A4F), title: "Agents", value: agentsLabel) {
                        environment.router.push(.agents)
                    }
                    LinkRow(symbol: "chart.pie", title: "Your daily limit", value: dailyLimitLabel, isLast: true) {
                        environment.router.push(.settingsDailyLimit)
                    }
                }

                SectionLabel(text: "Security").padding(.top, 24)
                group {
                    LinkRow(symbol: "person.badge.key", title: "Passkeys", value: passkeyLabel) {
                        environment.router.push(.settingsSecurity)
                    }
                    LinkRow(symbol: "iphone", title: "Devices and sessions", value: devicesLabel) {
                        environment.router.push(.settingsSecurity)
                    }
                    LinkRow(symbol: "lock", title: "How your money is held", isLast: true) { showingCustody = true }
                }

                SectionLabel(text: "Others").padding(.top, 24)
                group {
                    LinkRow(symbol: "arrow.left.arrow.right", title: "Live rates") { showingRates = true }
                    appearanceRow
                    if Festive.isSeason() { festiveRow }
                    LinkRow(symbol: "rectangle.portrait.and.arrow.right", title: "Sign out", isLast: true) {
                        confirmingSignOut = true
                    }
                }
            }
            .padding(.bottom, 24)
        }
        .scrollIndicators(.hidden)
        .fliqScreen("Settings")
        .task { await load() }
        .sheet(isPresented: $showingRates) {
            LiveRatesSheet()
                .presentationDetents([.medium])
        }
        .sheet(isPresented: $showingPlus) {
            PlusView()
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
                .presentationCornerRadius(32)
                .presentationBackground(Theme.sheet)
        }
        .sheet(isPresented: $showingCustody) {
            CustodySheet(vault: user?.vault)
                .presentationDetents([.medium])
        }
        .confirmationDialog("Sign out of fliq on this iPhone?", isPresented: $confirmingSignOut, titleVisibility: .visible) {
            Button("Sign out", role: .destructive) {
                Task { await environment.signOut() }
            }
        } message: {
            Text("Your money stays in your account. You can sign back in with your passkey.")
        }
    }

    private func load() async {
        async let me = try? environment.api.me()
        async let keys = try? environment.api.passkeys().items
        async let sessions = try? environment.api.deviceSessions().items
        async let agents: Void = environment.agents.load()
        async let daily = try? environment.limits.limits()
        limits = await daily ?? limits
        user = await me
        passkeys = await keys ?? []
        devices = await sessions ?? []
        await agents
    }

    private var profileCard: some View {
        HStack(spacing: 16) {
            Button { editingAvatar = true } label: {
                PersonAvatar(name: profile.displayName ?? profile.name ?? "f", photoURL: user?.photoUrl.flatMap(URL.init(string:)), size: 64)
                    .overlay(alignment: .bottomTrailing) {
                        Icon("camera", size: 12)
                            .foregroundStyle(Theme.onInverse)
                            .frame(width: 22, height: 22)
                            .background(Theme.inverse, in: Circle())
                            .overlay(Circle().strokeBorder(Theme.surface, lineWidth: 2))
                    }
            }
            .accessibilityLabel("Edit avatar")
            .sheet(isPresented: $editingAvatar) {
                EditAvatarSheet(
                    user: $user,
                    name: profile.displayName ?? profile.name ?? "f",
                    handle: (user?.nearAccount ?? profile.name).map { FliqName.display($0) }
                )
                .presentationDetents([.medium])
                .presentationDragIndicator(.visible)
                .presentationCornerRadius(32)
                .presentationBackground(Theme.sheet)
            }
            VStack(alignment: .leading, spacing: 4) {
                Text(user?.displayName ?? profile.displayName ?? "Your profile").font(.system(size: 19, weight: .semibold))
                Text((user?.nearAccount ?? profile.name).map(FliqName.display) ?? "No fliq name yet")
                    .font(.system(size: 13, design: .monospaced))
                    .foregroundStyle(Theme.textSecondary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
            }
            Spacer()
            if user?.verified == true { Pill(text: "Verified") }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 16)
        .fliqGlass(RoundedRectangle(cornerRadius: 18))
    }

    /// System, Light or Dark, like Cash App and Revolut. It applies the moment it is picked.
    private var appearanceRow: some View {
        Menu {
            Picker("Appearance", selection: $appearance) {
                ForEach(Appearance.allCases) { Text($0.title).tag($0) }
            }
        } label: {
            CardRow {
                Icon("circle.lefthalf.filled", size: 22)
                Text("Appearance")
                Spacer()
                Text(appearance.title).font(.system(size: 13)).foregroundStyle(Theme.textSecondary)
                Icon("chevron.up.chevron.down", size: 14)
                    .foregroundStyle(Theme.textTertiary)
            }
            .contentShape(Rectangle())
        }
        .foregroundStyle(Theme.textPrimary)
        .accessibilityLabel("Appearance, \(appearance.title)")
    }

    /// Only there in the season. Off takes the snow, the lights and the hat away everywhere.
    private var festiveRow: some View {
        CardRow {
            Image(systemName: "snowflake").font(.system(size: 18)).frame(width: 22, height: 22)
            Toggle("Christmas look", isOn: Binding(get: { !festiveOff }, set: { festiveOff = !$0 }))
                .tint(Theme.confirmed)
                .accessibilityIdentifier("settings.festive")
        }
        .foregroundStyle(Theme.textPrimary)
    }

    private func group<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        VStack(spacing: 0) { content() }
            .fliqGlass(RoundedRectangle(cornerRadius: 16))
    }

    private var homeCurrency: Country {
        user?.homeCurrency == "KES" ? .ke : .ng
    }

    private var ownAccountLabel: String? {
        environment.accounts.own.map { "\($0.institution) ···\($0.number.suffix(4))" } ?? "Not added"
    }

    private var dailyLimitLabel: String? {
        guard let limits else { return nil }
        guard let limit = limits.limitAmount else { return "Not set" }
        return "$" + Money.dollars(limit)
    }

    private var inviteLabel: String? {
        guard let referrals = environment.referrals, referrals.enabled else { return nil }
        return referrals.totalPoints > 0 ? PlanOverview.points(referrals.totalPoints) : "Earn \(PlanOverview.points(referrals.inviterPoints)) a friend"
    }

    private var agentsLabel: String {
        let active = environment.agents.agents.filter { $0.status == .active }.count
        return "\(active) active"
    }

    private var passkeyLabel: String? {
        guard !passkeys.isEmpty else { return nil }
        return devices.first(where: \.current)?.device ?? "\(passkeys.count) on this account"
    }

    private var devicesLabel: String? {
        devices.isEmpty ? nil : "\(devices.count) signed in"
    }
}

/// Where the money sits, in plain words.
private struct CustodySheet: View {
    let vault: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("How your money is held").font(.system(size: 20, weight: .semibold))
            Text("Your dollars are USDC on Solana, in your own wallet secured by your passkey and set up through Turnkey. Money only moves when you approve it on your device, or when an agent pays within the limits you set.")
            Text("fliq doesn't hold your money and never sees your wallet's private key.")
            if let vault {
                Text(vault)
                    .font(.system(size: 13, design: .monospaced))
                    .foregroundStyle(Theme.textTertiary)
            }
            Spacer()
        }
        .font(.system(size: 15))
        .foregroundStyle(Theme.textSecondary)
        .padding(24)
        .frame(maxWidth: .infinity, alignment: .leading)
        .presentationBackground(Theme.sheetDeep)
    }
}

/// A settings row that opens something: icon, title, optional value, chevron.
struct LinkRow<Mark: View>: View {
    let symbol: String
    var symbolColor: Color = Theme.textPrimary
    let title: String
    var value: String?
    var isLast = false
    let action: () -> Void
    @ViewBuilder var mark: () -> Mark

    var body: some View {
        Button(action: action) {
            CardRow(isLast: isLast) {
                Icon(symbol, size: 22).foregroundStyle(symbolColor)
                Text(title)
                Spacer()
                mark()
                if let value {
                    Text(value).font(.system(size: 13)).foregroundStyle(Theme.textSecondary)
                }
                Icon("chevron.right", size: 16)
                    .foregroundStyle(Theme.textTertiary)
            }
            .contentShape(Rectangle())
        }
        .foregroundStyle(Theme.textPrimary)
    }
}

extension LinkRow where Mark == EmptyView {
    init(symbol: String, symbolColor: Color = Theme.textPrimary, title: String, value: String? = nil, isLast: Bool = false, action: @escaping () -> Void) {
        self.init(symbol: symbol, symbolColor: symbolColor, title: title, value: value, isLast: isLast, action: action) { EmptyView() }
    }
}

/// A settings row that only shows a fact.
struct InfoRow<Mark: View>: View {
    let symbol: String?
    let title: String
    var detail: String?
    var value: String?
    var isLast = false
    @ViewBuilder var mark: () -> Mark

    var body: some View {
        CardRow(isLast: isLast) {
            if let symbol { Icon(symbol, size: 22) }
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                if let detail { Text(detail).font(.system(size: 13)).foregroundStyle(Theme.textSecondary) }
            }
            Spacer()
            mark()
            if let value { Text(value).font(.system(size: 13)).foregroundStyle(Theme.textSecondary) }
        }
        .foregroundStyle(Theme.textPrimary)
        .accessibilityElement(children: .combine)
    }
}

extension InfoRow where Mark == EmptyView {
    init(symbol: String?, title: String, detail: String? = nil, value: String? = nil, isLast: Bool = false) {
        self.init(symbol: symbol, title: title, detail: detail, value: value, isLast: isLast) { EmptyView() }
    }
}
