import SwiftUI

/// Send, as its own screen: your bank account and the ones you saved, the wallets you named, a fliq username, and a
/// box at the bottom that reads anything pasted into it.
struct SendView: View {
    let onPick: (MoneyWay) -> Void
    let onWallet: (SavedWallet) -> Void
    let onManage: () -> Void
    @Environment(AppEnvironment.self) private var environment
    @State private var lookup: BankLookup
    @State private var text = ""
    @State private var draft: WalletDraft?
    @FocusState private var focused: Bool

    init(api: any FliqAPI, saved: [VerifiedAccount], onPick: @escaping (MoneyWay) -> Void, onWallet: @escaping (SavedWallet) -> Void, onManage: @escaping () -> Void) {
        self.onPick = onPick
        self.onWallet = onWallet
        self.onManage = onManage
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
        .animation(.snappy(duration: 0.25), value: target)
        .animation(.snappy(duration: 0.25), value: lookup.state)
        .task(id: target) {
            guard case .bankNumber(let number) = target else { return lookup.reset() }
            await lookup.find(number)
        }
        .sheet(item: $draft) { draft in
            AddWalletView(draft: draft) { self.draft = nil }
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
                .presentationCornerRadius(32)
                .presentationBackground(Color(hex: 0x161616))
        }
    }

    // MARK: Lists

    @ViewBuilder private var lists: some View {
        header("Bank accounts") {
            Button("Manage", action: onManage)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Theme.textPrimary)
                .padding(.horizontal, 14)
                .frame(height: 34)
                .fliqGlass(Capsule(), interactive: true)
                .accessibilityIdentifier("send.manage")
        }
        if let own { bankRow(own, detail: "Your account") }
        ForEach(saved, id: \.self) { bankRow($0, detail: nil) }
        row(title: "New bank account", isLast: true, action: { onPick(.toBank) }) {
            Icon("plus", size: 22)
        } detail: {
            HStack(spacing: 8) {
                LogoStack(images: ["Bank-opay", "Bank-gtbank", "Bank-access-bank"], size: 20)
                Text("Any Nigerian bank")
            }
        }

        header("Wallet addresses")
        ForEach(wallets) { wallet in
            row(title: wallet.label, isLast: false, action: { onWallet(wallet) }) {
                Icon("wallet.bifold", size: 22)
                    .overlay(alignment: .bottomTrailing) { ChainBadge(chain: wallet.network, size: 20).offset(x: 14, y: 14) }
            } detail: {
                Text(wallet.shortAddress)
            }
        }
        row(title: "New wallet", isLast: true, action: { draft = WalletDraft() }) {
            Icon("plus", size: 22)
        } detail: {
            HStack(spacing: 8) {
                LogoStack(images: WalletChain.allCases.map(\.image), size: 20)
                Text("\(WalletChain.allCases.count) networks")
            }
        }

        header("New")
        row(title: "Username", isLast: true, action: { onPick(.person(nil)) }) {
            Text("@").font(.system(size: 22, weight: .semibold))
        } detail: {
            Text("Instantly on fliq, no fee")
        }
    }

    private func bankRow(_ account: VerifiedAccount, detail: String?) -> some View {
        row(title: account.accountName.localizedCapitalized, isLast: false, action: { onPick(.bank(account)) }) {
            InstitutionLogo(logoKey: account.logoKey, name: account.institution, size: 52)
        } detail: {
            Text([detail, account.institution, String(account.number.suffix(4))].compactMap { $0 }.joined(separator: " · "))
        }
    }

    private func header<Trailing: View>(_ title: String, @ViewBuilder trailing: () -> Trailing = { EmptyView() }) -> some View {
        HStack {
            Text(title)
                .font(.system(size: 17, weight: .medium))
                .foregroundStyle(Theme.textSecondary)
                .accessibilityAddTraits(.isHeader)
            Spacer()
            trailing()
        }
        .padding(.top, 24)
        .padding(.bottom, 4)
    }

    private func row<Mark: View, Detail: View>(title: String, isLast: Bool, action: @escaping () -> Void, @ViewBuilder mark: () -> Mark, @ViewBuilder detail: () -> Detail) -> some View {
        Button(action: action) {
            HStack(spacing: 14) {
                mark()
                    .foregroundStyle(Theme.textPrimary)
                    .frame(width: 52, height: 52)
                    .background(Theme.surfaceRaised, in: Circle())
                VStack(alignment: .leading, spacing: 3) {
                    Text(title)
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(Theme.textPrimary)
                    detail()
                        .font(.system(size: 15))
                        .foregroundStyle(Theme.textSecondary)
                }
                .lineLimit(1)
                Spacer(minLength: 8)
                Icon("chevron.right", size: 16)
                    .foregroundStyle(Theme.textTertiary)
            }
            .padding(.vertical, 12)
            .contentShape(Rectangle())
            .overlay(alignment: .bottom) {
                if !isLast { Rectangle().fill(Color.white.opacity(0.06)).frame(height: 1).padding(.leading, 66) }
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
                    Icon("wallet.bifold", size: 22)
                } detail: {
                    Text(wallet.shortAddress)
                }
            }
        }
        if target != .unknown || (banks.isEmpty && named.isEmpty) {
            SendMatch(target: target, lookup: lookup, onPick: onPick)
                .padding(.top, 20)
        }
    }

    private var searchBar: some View {
        HStack(spacing: 10) {
            Icon("magnifyingglass", size: 18)
                .foregroundStyle(Theme.textSecondary)
            TextField("", text: $text, prompt: Text("Name, @username, account or wallet").foregroundStyle(Theme.textTertiary))
                .focused($focused)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .font(.system(size: 17))
                .accessibilityIdentifier("send.search")
            if text.isEmpty {
                PasteButton(payloadType: String.self) { pasted in
                    if let first = pasted.first { text = first.trimmingCharacters(in: .whitespacesAndNewlines) }
                }
                .labelStyle(.titleOnly)
                .buttonBorderShape(.capsule)
                .tint(.white)
                .controlSize(.regular)
            } else {
                Button { text = "" } label: {
                    Icon("xmark.circle.fill", size: 20).foregroundStyle(Theme.textTertiary)
                }
                .accessibilityLabel("Clear")
            }
        }
        .padding(.leading, 18)
        .padding(.trailing, 8)
        .frame(height: 58)
        .fliqGlass(Capsule())
        .padding(.bottom, 8)
    }
}
