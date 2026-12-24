import SwiftUI
import UIKit

struct SecurityView: View {
    @Environment(AppEnvironment.self) private var environment
    @State private var passkeys: [Passkey]?
    @State private var devices: [DeviceSession]?
    @State private var signingOut: DeviceSession?
    @State private var settingPasscode = false
    @State private var backup: RecoveryState?
    @State private var accountKeys: [AccountKey]?
    @State private var removing: AccountKey?
    @State private var keyMessage: String?

    var body: some View {
        ScrollView {
            VStack(spacing: 0) {
                SectionLabel(text: "Passkeys").padding(.top, 20)
                card {
                    if let passkeys, !passkeys.isEmpty {
                        ForEach(Array(passkeys.enumerated()), id: \.element.id) { index, passkey in
                            CardRow(isLast: index == passkeys.count - 1) {
                                Icon("person.badge.key", size: 22)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(passkey.transports.contains("hybrid") ? "iCloud Keychain passkey" : "Passkey on this device")
                                    Text(passkeyDetail(passkey)).font(.system(size: 13)).foregroundStyle(Theme.textSecondary)
                                }
                                Spacer()
                                Pill(text: "Active")
                            }
                        }
                    } else {
                        placeholder(passkeys == nil ? "Loading" : "No passkey yet. You signed in with email.")
                    }
                }

                SectionLabel(text: "Backup").padding(.top, 24)
                card {
                    LinkRow(symbol: "arrow.counterclockwise", title: "Account backup", value: backupLabel, isLast: true) {
                        environment.router.push(.settingsBackup)
                    }
                }

                if let keys = accountKeys, !keys.isEmpty {
                    SectionLabel(text: "Can move your money").padding(.top, 24)
                    card {
                        ForEach(Array(keys.enumerated()), id: \.element.id) { index, key in
                            CardRow(isLast: index == keys.count - 1) {
                                Icon(Self.symbol(key.holder), size: 22)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(Self.name(key.holder))
                                    Text(Self.note(key.holder)).font(.system(size: 13)).foregroundStyle(Theme.textSecondary)
                                }
                                Spacer()
                                if key.holder == .other {
                                    Button("Remove") { removing = key }
                                        .font(.system(size: 13, weight: .medium))
                                        .foregroundStyle(Theme.danger)
                                } else if key.holder == .thisIPhone {
                                    Circle().fill(Theme.confirmed).frame(width: 6, height: 6)
                                }
                            }
                        }
                    }
                    if let keyMessage {
                        Text(keyMessage)
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.warning)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.horizontal, 4)
                            .padding(.top, 8)
                    }
                }

                SectionLabel(text: "App lock").padding(.top, 24)
                appLock

                SectionLabel(text: "Sending").padding(.top, 24)
                card {
                    InfoRow(symbol: nil, title: "Confirms each send", value: "Passkey, \(LockBiometry.name)")
                    InfoRow(symbol: nil, title: "Changes agents' limits", value: "Passkey, \(LockBiometry.name)", isLast: true)
                }
                Text("Your passkey signs every send and every change to an agent's limits. It opens with \(LockBiometry.name) or your iPhone passcode, so no one else can move your money, fliq included. It is separate from App lock, which only keeps the app closed.")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.textTertiary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 4)
                    .padding(.top, 8)

                SectionLabel(text: "Devices and sessions").padding(.top, 24)
                card {
                    if let devices, !devices.isEmpty {
                        ForEach(Array(devices.enumerated()), id: \.element.id) { index, device in
                            CardRow(isLast: index == devices.count - 1) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(device.device)
                                    Text(device.current ? "This device · active now" : "Last active \(device.lastActiveAt.formatted(.relative(presentation: .named)))")
                                        .font(.system(size: 13))
                                        .foregroundStyle(Theme.textSecondary)
                                }
                                Spacer()
                                if device.current {
                                    Circle().fill(Theme.confirmed).frame(width: 6, height: 6)
                                } else {
                                    Button("Sign out") { signingOut = device }
                                        .font(.system(size: 13, weight: .medium))
                                        .foregroundStyle(Theme.danger)
                                }
                            }
                        }
                    } else {
                        placeholder(devices == nil ? "Loading" : "Only this iPhone")
                    }
                }
            }
            .foregroundStyle(Theme.textPrimary)
            .padding(.bottom, 24)
        }
        .scrollIndicators(.hidden)
        .fliqScreen("Security")
        .task { await load() }
        .sheet(isPresented: $settingPasscode) {
            NavigationStack {
                NewPasscodeView { digits in
                    environment.lock.setPasscode(digits)
                    settingPasscode = false
                }
            }
            .presentationBackground(Theme.sheet)
        }
        .confirmationDialog(
            "Remove this device?",
            isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
            titleVisibility: .visible
        ) {
            Button("Remove device", role: .destructive) {
                guard let key = removing else { return }
                Task { await remove(key) }
            }
        } message: {
            Text("It will no longer be able to move your money. If it is an iPhone you still use, you can add it again with your backup.")
        }
        .confirmationDialog(
            "Sign out \(signingOut?.device ?? "this device")?",
            isPresented: Binding(get: { signingOut != nil }, set: { if !$0 { signingOut = nil } }),
            titleVisibility: .visible
        ) {
            Button("Sign out", role: .destructive) {
                guard let device = signingOut else { return }
                Task {
                    try? await environment.api.revokeSession(id: device.sessionId)
                    await load()
                }
            }
        }
    }

    private var appLock: some View {
        let lock = environment.lock
        return card {
            CardRow {
                Icon(LockBiometry.symbol, size: 22)
                Toggle("Lock with \(LockBiometry.name)", isOn: Binding(get: { lock.usesBiometrics }, set: { on in
                    if !on { return lock.useBiometrics(false) }
                    Task { if await LockBiometry.unlock(allowDevicePasscode: false) { lock.useBiometrics(true) } }
                }))
                .tint(Theme.confirmed)
            }
            CardRow {
                Icon("lock", size: 22)
                Text("Passcode")
                Spacer()
                if lock.hasPasscode {
                    Button("Change") { settingPasscode = true }.foregroundStyle(Theme.textPrimary)
                    Button("Remove") { lock.removePasscode() }.foregroundStyle(Theme.danger)
                } else {
                    Button("Set") { settingPasscode = true }.foregroundStyle(Theme.textPrimary)
                }
            }
            .font(.system(size: 15, weight: .medium))
            CardRow(isLast: true) {
                Icon("timer", size: 22)
                Text("Lock")
                Spacer()
                Picker("Lock", selection: Binding(get: { lock.delay }, set: { lock.setDelay($0) })) {
                    ForEach(AppLock.Delay.allCases) { Text($0.title).tag($0) }
                }
                .labelsHidden()
                .tint(Theme.textSecondary)
                .disabled(!lock.isEnabled)
            }
        }
    }

    private func load() async {
        async let keys = try? environment.api.passkeys().items
        async let sessions = try? environment.api.deviceSessions().items
        passkeys = await keys ?? []
        devices = await sessions ?? []
        backup = await environment.recovery.state()
        accountKeys = await environment.recovery.keys()
    }

    static func name(_ holder: AccountKey.Holder) -> String {
        switch holder {
        case .thisIPhone: "This iPhone"
        case .backup: "iCloud backup"
        case .other: "Another device"
        }
    }

    static func note(_ holder: AccountKey.Holder) -> String {
        switch holder {
        case .thisIPhone: "Asks for Face ID every time"
        case .backup: "Adds a new iPhone if you lose this one"
        case .other: "Remove it if you no longer have it"
        }
    }

    private static func symbol(_ holder: AccountKey.Holder) -> String {
        holder == .backup ? "arrow.counterclockwise" : "iphone"
    }

    private func remove(_ key: AccountKey) async {
        do {
            try await environment.recovery.remove(key)
            keyMessage = nil
            accountKeys?.removeAll { $0 == key }
        } catch let error as KeychainError where error.status == errSecUserCanceled {
            return
        } catch TransferError.stillPending {
            keyMessage = "Still going through. Check back in a minute."
        } catch {
            keyMessage = "That device wasn't removed. Nothing changed. Try again."
        }
    }

    private var backupLabel: String? {
        switch backup {
        case .backedUp: "On"
        case .notBackedUp: "Off"
        case .canRestore, .cannotSign, nil: nil
        }
    }

    private func passkeyDetail(_ passkey: Passkey) -> String {
        let made = "Made \(passkey.createdAt.formatted(date: .abbreviated, time: .omitted))"
        guard let used = passkey.lastUsedAt else { return made }
        return made + " · used \(used.formatted(.relative(presentation: .named)))"
    }

    private func card<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        VStack(spacing: 0) { content() }
            .fliqGlass(RoundedRectangle(cornerRadius: 16))
    }

    private func placeholder(_ text: String) -> some View {
        CardRow(isLast: true) {
            Text(text).foregroundStyle(Theme.textSecondary)
            Spacer()
        }
    }
}

struct Pill: View {
    let text: String
    var color: Color = Theme.confirmed
    var fill: Color = Theme.confirmedFill

    var body: some View {
        Text(text)
            .font(.system(size: 12, weight: .medium))
            .foregroundStyle(color)
            .padding(.horizontal, 10)
            .frame(height: 26)
            .background(fill, in: Capsule())
    }
}
