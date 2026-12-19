import SwiftUI

/// Send's one box: paste an account number, a wallet address or a fliq name, and it works out which one it is. An
/// account number is matched to its bank by asking the banks, so the user never picks one first.
struct SendBox: View {
    let onPick: (MoneyWay) -> Void
    @State private var lookup: BankLookup
    @State private var text = ""
    @FocusState private var focused: Bool

    init(api: any FliqAPI, saved: [VerifiedAccount], onPick: @escaping (MoneyWay) -> Void) {
        self.onPick = onPick
        _lookup = State(initialValue: BankLookup(api: api, saved: saved))
    }

    private var target: SendTarget { SendTarget.read(text) }

    var body: some View {
        VStack(spacing: 12) {
            field
            SendMatch(target: target, lookup: lookup, onPick: onPick)
        }
        .animation(.snappy(duration: 0.25), value: target)
        .animation(.snappy(duration: 0.25), value: lookup.state)
        .task(id: target) {
            guard case .bankNumber(let number) = target else { return lookup.reset() }
            await lookup.find(number)
        }
        .task {
            try? await Task.sleep(for: .milliseconds(350))
            focused = true
        }
    }

    private var field: some View {
        HStack(spacing: 10) {
            TextField("", text: $text, prompt: Text("Account number, wallet or fliq name").foregroundStyle(Theme.textTertiary))
                .focused($focused)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .font(.system(size: 17))
                .accessibilityIdentifier("send.box")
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
                    Icon("xmark.circle.fill", size: 20).foregroundStyle(Theme.textTertiary)
                }
                .accessibilityLabel("Clear")
            }
        }
        .padding(.leading, 18)
        .padding(.trailing, 12)
        .frame(height: 58)
        .fliqGlass(Capsule())
    }

}

/// What a typed or pasted send target turned out to be, as one card of rows to tap.
struct SendMatch: View {
    let target: SendTarget
    let lookup: BankLookup
    let onPick: (MoneyWay) -> Void

    var body: some View {
        VStack(spacing: 0) { result }
            .fliqGlass(RoundedRectangle(cornerRadius: 24))
    }

    @ViewBuilder private var result: some View {
        switch target {
        case .empty:
            SheetRow(title: "Saved and recent", detail: "People and accounts you paid before", grouped: true, action: { onPick(.saved) }) {
                Icon("person.2", size: 22)
            }
        case .partNumber(let count):
            note("Bank account", "\(count) of 10 digits", icon: "building.columns")
        case .bankNumber:
            bank
        case .person(let account):
            SheetRow(title: "Pay \(FliqName.display(account))", detail: "fliq user · instant, no fee", grouped: true, action: { onPick(.person(account)) }) {
                FliqUserMark(size: 34)
            }
        case .wallet(let address):
            SheetRow(title: "Send to wallet", detail: WithdrawAddress.short(address), grouped: true, action: { onPick(.toWallet(address)) }) {
                Icon("wallet.bifold", size: 24)
            }
        case .unknown:
            note("We can't read that", "Paste an account number, a wallet address or a fliq name.", icon: "questionmark")
        }
    }

    @ViewBuilder private var bank: some View {
        switch lookup.state {
        case .idle, .searching:
            HStack(spacing: 16) {
                ProgressView().frame(width: 44, height: 44)
                Text("Finding the bank…").font(.system(size: 17, weight: .semibold))
                Spacer()
            }
            .padding(16)
        case .found(let accounts):
            ForEach(Array(accounts.enumerated()), id: \.offset) { _, account in
                SheetRow(title: account.accountName.localizedCapitalized, detail: "\(account.institution) · \(account.number)", grouped: true, action: { onPick(.bank(account)) }) {
                    InstitutionLogo(logoKey: account.logoKey, name: account.institution, size: 40)
                }
                SheetDivider()
            }
            chooseBank("Not the right bank? Choose it")
        case .notFound:
            note("No bank found yet", "We checked the usual banks. Choose the bank and we'll confirm the name.", icon: "building.columns")
            SheetDivider()
            chooseBank("Choose the bank")
        }
    }

    private func chooseBank(_ title: String) -> some View {
        Button { onPick(.toBank) } label: {
            Text(title)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Theme.textSecondary)
                .frame(maxWidth: .infinity)
                .frame(height: 48)
                .contentShape(Rectangle())
        }
        .buttonStyle(.pressable(scale: 0.98))
    }

    private func note(_ title: String, _ detail: String, icon: String) -> some View {
        HStack(spacing: 16) {
            Icon(icon, size: 22)
                .foregroundStyle(Theme.textSecondary)
                .frame(width: 44, height: 44)
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(.system(size: 17, weight: .semibold))
                Text(detail).font(.system(size: 14)).foregroundStyle(Theme.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
        .padding(16)
    }
}
