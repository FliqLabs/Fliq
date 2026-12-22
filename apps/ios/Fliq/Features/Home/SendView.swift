import SwiftUI

/// Send, as its own screen: your bank account and the ones you saved, the wallets you named, a fliq username, and a
/// box at the bottom that reads anything pasted into it. A new wallet is sent to first and named after, if at all.
struct SendView: View {
    let onPick: (MoneyWay) -> Void
    let onWallet: (SavedWallet) -> Void
    let onManage: () -> Void
    let onScan: () -> Void
    private let api: any FliqAPI
    @Environment(AppEnvironment.self) private var environment
    @State private var lookup: BankLookup
    @State private var recentPeople: [RecentPerson] = []
    @State private var named: Person?
    @State private var isLookingUp = false
    @State private var text = ""
    @FocusState private var focused: Bool

    init(api: any FliqAPI, saved: [VerifiedAccount], onPick: @escaping (MoneyWay) -> Void, onWallet: @escaping (SavedWallet) -> Void, onManage: @escaping () -> Void, onScan: @escaping () -> Void) {
        self.onPick = onPick
        self.onWallet = onWallet
        self.onManage = onManage
        self.onScan = onScan
        self.api = api
        _lookup = State(initialValue: BankLookup(api: api, saved: saved))
    }

    private var target: SendTarget { SendTarget.read(text) }
    private var own: VerifiedAccount? { environment.accounts.own }
    private var saved: [VerifiedAccount] { environment.accounts.saved.filter { $0 != own } }
    private var wallets: [SavedWallet] { environment.wallets.saved }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                if text.isEmpty { lists } else { matches }
            }
            .padding(.bottom, 24)
        }
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .bottom) { searchBar }
        .fliqScreen("Send")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button(action: onScan) { Icon("qrcode.viewfinder", size: 20).foregroundStyle(Theme.textPrimary) }
                    .accessibilityLabel("Scan to pay")
            }
        }
        .animation(.snappy(duration: 0.25), value: target)
        .animation(.snappy(duration: 0.25), value: lookup.state)
        .task(id: target) {
            guard case .bankNumber(let number) = target else { return lookup.reset() }
            await lookup.find(number)
        }
        .task(id: typedName) { await lookUp(typedName) }
        .task { recentPeople = (try? await api.recentPeople().items) ?? [] }
    }

    // MARK: Lists

    @ViewBuilder private var lists: some View {
        header("Bank accounts") {
            Button("Manage", action: onManage)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.textPrimary)
                .padding(.horizontal, 12)
                .frame(height: 28)
                .fliqGlass(Capsule(), interactive: true)
                .accessibilityIdentifier("send.manage")
        }
        if banks.count > Self.rowLimit {
            strip {
                ForEach(banks, id: \.self) { account in
                    chip(Self.firstName(account.accountName), action: { onPick(.bank(account)) }) {
                        InstitutionLogo(logoKey: account.logoKey, name: account.institution, size: 56)
                    }
                    .accessibilityIdentifier(account.accountName.localizedCapitalized)
                }
                chip("New", action: { onPick(.toBank) }) { newMark }
                    .accessibilityIdentifier("Send to a new bank account")
            }
        } else {
            if let own { bankRow(own, detail: "Your account") }
            ForEach(saved, id: \.self) { bankRow($0, detail: nil) }
            row(title: "Send to a new bank account", isLast: true, action: { onPick(.toBank) }) {
                Icon("plus", size: 16)
            } detail: {
                HStack(spacing: 8) {
                    LogoStack(images: ["Bank-opay", "Bank-gtbank", "Bank-access-bank"], size: 16)
                    Text("Nigeria, Kenya, Uganda, Tanzania, Rwanda")
                }
            }
        }

        header("Wallet addresses")
        if wallets.count > Self.rowLimit {
            strip {
                ForEach(wallets) { wallet in
                    chip(wallet.label, action: { onWallet(wallet) }) {
                        Icon("wallet.bifold", size: 22)
                            .foregroundStyle(Theme.textPrimary)
                            .frame(width: 56, height: 56)
                            .background(Theme.surfaceRaised, in: Circle())
                            .overlay(alignment: .bottomTrailing) { ChainBadge(chain: wallet.network, size: 20).offset(x: 2, y: 2) }
                    }
                    .accessibilityIdentifier(wallet.label)
                }
                chip("New", action: { onPick(.toWallet(nil)) }) { newMark }
                    .accessibilityIdentifier("New wallet")
            }
        } else {
            ForEach(wallets) { wallet in
                row(title: wallet.label, isLast: false, action: { onWallet(wallet) }) {
                    Icon("wallet.bifold", size: 17)
                        .overlay(alignment: .bottomTrailing) { ChainBadge(chain: wallet.network, size: 15).offset(x: 11, y: 11) }
                } detail: {
                    Text(wallet.shortAddress)
                }
            }
            row(title: "New wallet", isLast: true, action: { onPick(.toWallet(nil)) }) {
                Icon("plus", size: 16)
            } detail: {
                HStack(spacing: 8) {
                    LogoStack(images: WalletChain.allCases.map(\.image), size: 16)
                    Text("\(WalletChain.allCases.count) networks")
                }
            }
        }

        header("New")
        row(title: "Username", isLast: true, action: { focused = true }) {
            Text("@").font(.system(size: 17, weight: .semibold))
        } detail: {
            Text("Instantly on fliq, no fee")
        }
    }

    /// Up to this many saved accounts or wallets read fine as a list. Past it the list would push everything else off
    /// the screen, so each section becomes a sideways row of round chips, like the people on Home.
    static let rowLimit = 3

    private var banks: [VerifiedAccount] { [own].compactMap { $0 } + saved }

    private func strip<Content: View>(@ViewBuilder content: () -> Content) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(alignment: .top, spacing: 16) { content() }
                .padding(.horizontal, 2)
        }
        .scrollClipDisabled()
        .padding(.top, 12)
        .padding(.bottom, 4)
    }

    private func chip<Mark: View>(_ name: String, action: @escaping () -> Void, @ViewBuilder mark: () -> Mark) -> some View {
        Button(action: action) {
            VStack(spacing: 6) {
                mark()
                Text(name).font(.system(size: 12)).foregroundStyle(Theme.textPrimary).lineLimit(1)
            }
            .frame(width: 64)
        }
        .buttonStyle(.pressable)
    }

    private var newMark: some View {
        Icon("plus", size: 22)
            .foregroundStyle(Theme.textSecondary)
            .frame(width: 56, height: 56)
            .overlay(Circle().strokeBorder(Theme.hairline, style: StrokeStyle(lineWidth: 1.5, dash: [4, 4])))
    }

    /// "Oyeyipo Emmanuel Olanrewaju" is one chip wide as "Oyeyipo".
    static func firstName(_ accountName: String) -> String {
        accountName.split(separator: " ").first.map { String($0).localizedCapitalized } ?? accountName
    }

    private func bankRow(_ account: VerifiedAccount, detail: String?) -> some View {
        row(title: account.accountName.localizedCapitalized, isLast: false, action: { onPick(.bank(account)) }) {
            InstitutionLogo(logoKey: account.logoKey, name: account.institution, size: 40)
        } detail: {
            Text([detail, account.institution, String(account.number.suffix(4))].compactMap { $0 }.joined(separator: " · "))
        }
    }

    private func header<Trailing: View>(_ title: String, @ViewBuilder trailing: () -> Trailing = { EmptyView() }) -> some View {
        HStack {
            Text(title)
                .font(.system(size: 14, weight: .medium))
                .foregroundStyle(Theme.textSecondary)
                .accessibilityAddTraits(.isHeader)
            Spacer()
            trailing()
        }
        .padding(.top, 20)
        .padding(.bottom, 2)
    }

    private func row<Mark: View, Detail: View>(title: String, isLast: Bool, action: @escaping () -> Void, @ViewBuilder mark: () -> Mark, @ViewBuilder detail: () -> Detail) -> some View {
        Button(action: action) {
            HStack(spacing: 12) {
                mark()
                    .foregroundStyle(Theme.textPrimary)
                    .frame(width: 40, height: 40)
                    .background(Theme.surfaceRaised, in: Circle())
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Theme.textPrimary)
                    detail()
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.textSecondary)
                }
                .lineLimit(1)
                Spacer(minLength: 8)
                Icon("chevron.right", size: 13)
                    .foregroundStyle(Theme.textTertiary)
            }
            .padding(.vertical, 9)
            .contentShape(Rectangle())
            .overlay(alignment: .bottom) {
                if !isLast { Rectangle().fill(Theme.wash(0.06)).frame(height: 1).padding(.leading, 52) }
            }
        }
        .buttonStyle(.pressable(scale: 0.98))
        .accessibilityIdentifier(title)
    }

    // MARK: Typing

    /// Saved accounts and wallets whose name, number or address holds what was typed, above what the text itself reads as.
    @ViewBuilder private var matches: some View {
        let typed = text.trimmingCharacters(in: .whitespaces).lowercased()
        let banks = ([own].compactMap { $0 } + saved).filter {
            $0.accountName.lowercased().contains(typed) || $0.number.contains(typed) || $0.institution.lowercased().contains(typed)
        }
        let named = wallets.filter { $0.label.lowercased().contains(typed) || $0.address.lowercased().contains(typed) }
        if !banks.isEmpty || !named.isEmpty {
            header("Saved")
            ForEach(banks, id: \.self) { bankRow($0, detail: $0 == own ? "Your account" : nil) }
            ForEach(named) { wallet in
                row(title: wallet.label, isLast: false, action: { onWallet(wallet) }) {
                    Icon("wallet.bifold", size: 17)
                } detail: {
                    Text(wallet.shortAddress)
                }
            }
        }
        let users = matchingUsers(typed)
        if !users.isEmpty {
            header("Users")
            ForEach(users, id: \.account) { user in
                row(title: FliqName.display(user.account), isLast: false, action: { onPick(.person(user.account)) }) {
                    PersonAvatar(name: user.name ?? FliqName.display(user.account), photoURL: user.photo, size: 40)
                } detail: {
                    Text(user.name ?? "On fliq")
                }
            }
        }
        if case .person(let account) = target {
            if users.isEmpty { userNote(account) }
        } else if target != .unknown || (banks.isEmpty && named.isEmpty) {
            SendMatch(target: target, lookup: lookup, onPick: onPick)
                .padding(.top, 20)
        }
    }

    // MARK: Users

    private struct User {
        let account: String
        let name: String?
        let photo: URL?
    }

    /// The fliq account the text would be, if it can be a fliq name at all.
    private var typedName: String? {
        if case .person(let account) = target { return account }
        return nil
    }

    /// People already paid whose name or display name holds the text, then whoever owns exactly that name.
    private func matchingUsers(_ typed: String) -> [User] {
        let bare = typed.hasPrefix("@") ? String(typed.dropFirst()) : typed
        guard !bare.isEmpty else { return [] }
        var users = recentPeople
            .filter { FliqName.display($0.nearAccount).lowercased().contains(bare) || ($0.displayName?.lowercased().contains(bare) ?? false) }
            .map { User(account: $0.nearAccount, name: $0.displayName, photo: $0.photoUrl.flatMap(URL.init(string:))) }
        if let named, !users.contains(where: { $0.account == named.nearAccount }) {
            users.append(User(account: named.nearAccount, name: named.displayName, photo: named.photoUrl.flatMap(URL.init(string:))))
        }
        return users
    }

    private func lookUp(_ account: String?) async {
        named = nil
        guard let account else { return }
        isLookingUp = true
        defer { isLookingUp = false }
        try? await Task.sleep(for: .milliseconds(250))
        guard !Task.isCancelled else { return }
        let found = try? await api.person(named: account)
        guard !Task.isCancelled else { return }
        named = found
    }

    private func userNote(_ account: String) -> some View {
        HStack(spacing: 12) {
            if isLookingUp { ProgressView().frame(width: 40, height: 40) }
            Text(isLookingUp ? "Looking for \(FliqName.display(account))…" : "No one on fliq is called \(FliqName.display(account))")
                .font(.system(size: 15))
                .foregroundStyle(Theme.textSecondary)
            Spacer(minLength: 0)
        }
        .padding(.top, 20)
    }

    private var searchBar: some View {
        HStack(spacing: 10) {
            Icon("magnifyingglass", size: 15)
                .foregroundStyle(Theme.textSecondary)
            TextField("", text: $text, prompt: Text("Name, @username, account or wallet").foregroundStyle(Theme.textTertiary))
                .focused($focused)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .font(.system(size: 15))
                .accessibilityIdentifier("send.search")
            if text.isEmpty {
                PasteButton(payloadType: String.self) { pasted in
                    if let first = pasted.first { text = first.trimmingCharacters(in: .whitespacesAndNewlines) }
                }
                .labelStyle(.titleOnly)
                .buttonBorderShape(.capsule)
                .tint(Theme.textPrimary)
                .controlSize(.small)
            } else {
                Button { text = "" } label: {
                    Icon("xmark.circle.fill", size: 17).foregroundStyle(Theme.textTertiary)
                }
                .accessibilityLabel("Clear")
            }
        }
        .padding(.leading, 16)
        .padding(.trailing, 8)
        .frame(height: 46)
        .fliqGlass(Capsule())
        .padding(.bottom, 8)
    }
}
