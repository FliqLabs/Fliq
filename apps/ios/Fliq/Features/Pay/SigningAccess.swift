import Foundation
import LocalAuthentication
import Observation
import Security
import SwiftUI

/// Why this iPhone could not sign a send, in words the user can act on. Nil for anything else, such as a cancelled
/// Face ID or a network error, which each flow explains itself.
enum SignFailure: Equatable {
    /// This iPhone's key is not on the account, and neither the passkey nor the backup could add it.
    case notAdded
    /// The Keychain only releases the key behind the device passcode, and none is set.
    case noPasscode
    /// The app has no account or vault to sign for.
    case signInAgain

    static let notAddedMessage = "Your passkey isn't set up to send for this account yet. Send once from a phone or browser that already can, and it works here after that."

    var message: String {
        switch self {
        case .notAdded: Self.notAddedMessage
        case .noPasscode: "Turn on a passcode in Settings to send."
        case .signInAgain: "Sign in again to send."
        }
    }

    init?(_ error: Error, passcodeSet: () -> Bool = DevicePasscode.isSet) {
        switch error {
        case let error as NEARRPCError where error.isUnknownAccessKey:
            self = .notAdded
        case TransferError.notSetUp, RecoveryError.noAccount:
            self = .signInAgain
        case RecoveryError.passkeyNotOnAccount, RecoveryError.noBackup:
            self = .notAdded
        case let error as KeychainError:
            if error.status == errSecUserCanceled { return nil }
            if error.status == errSecItemNotFound { self = .notAdded; return }
            guard !passcodeSet() else { return nil }
            self = .noPasscode
        default:
            return nil
        }
    }

    /// Face ID, the passcode or the passkey sheet was cancelled: nothing to say.
    static func isCancel(_ error: Error) -> Bool {
        switch error {
        case PasskeyError.cancelled, RecoveryError.notApproved: return true
        case let error as KeychainError: return error.status == errSecUserCanceled || error.status == errSecAuthFailed
        default: return false
        }
    }

    /// The chain or the Keychain says this iPhone's key cannot sign for the account.
    static func isThisIPhoneMissing(_ error: Error) -> Bool {
        switch error {
        case let error as NEARRPCError: error.isUnknownAccessKey
        case let error as KeychainError: error.status == errSecItemNotFound
        default: false
        }
    }
}

enum DevicePasscode {
    /// False only when the system says outright that no passcode is set.
    static func isSet() -> Bool {
        var error: NSError?
        if LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) { return true }
        return error?.code != LAError.passcodeNotSet.rawValue
    }
}

/// Where the passkey's NEAR key comes from. The app asks the passkey with the system sheet; tests hand a key over.
struct PasskeySource: Sendable {
    let key: @MainActor @Sendable (_ account: String?) async throws -> (any DeviceKeys)?

    /// The key from a passkey sign-in a moment ago, else the passkey sheet. Nil when this iOS or passkey cannot make one.
    static let system = PasskeySource { account in
        // No account, nothing to sign for: the sheet is never shown, as in the sample-data build.
        guard let account else { return nil }
        if let key = SessionPasskey.key(for: account) { return key }
        return try await PasskeyAuthenticator().passkeyKey(allowed: PasskeyMemory().ids)
    }

    /// Only the key from a sign-in a moment ago. Never shows anything.
    static let signedIn = PasskeySource { account in account.flatMap { SessionPasskey.key(for: $0) } }

    static let none = PasskeySource { _ in nil }
}

/// Which accounts have their passkey's key on them, so the passkey is asked for once per account, not on every send.
/// A try that did not finish, such as a cancelled sheet, waits a day before the next.
struct PasskeyLinks {
    var defaults: UserDefaults = .standard
    static let retryAfter: TimeInterval = 86_400

    func isDue(_ account: String, now: Date = .now) -> Bool {
        guard !defaults.bool(forKey: "passkey.linked.\(account)") else { return false }
        let tried = defaults.double(forKey: "passkey.tried.\(account)")
        return tried == 0 || now.timeIntervalSince1970 - tried >= Self.retryAfter
    }

    func tried(_ account: String, now: Date = .now) {
        defaults.set(now.timeIntervalSince1970, forKey: "passkey.tried.\(account)")
    }

    func linked(_ account: String) {
        defaults.set(true, forKey: "passkey.linked.\(account)")
    }
}

/// Signs money moves for the account. One rule for the user: Face ID with your passkey, and it sends.
///
/// - This iPhone's key is not on the account: Send asks the passkey, which adds this iPhone, and the send goes on in the
///   same tap. Without a passkey key on the account, the iCloud backup adds it. Only if neither can, one message says so.
/// - This iPhone can sign and the passkey's key is not on the account: after a send, the passkey is asked once and its
///   key is added, so a new iPhone or browser can send with the passkey alone. Never blocks a send.
@MainActor
@Observable
final class SigningAccess {
    /// True while the chain says this iPhone's key is not on the account. Send adds it first; nothing is blocked.
    private(set) var needsThisIPhone = false
    /// Putting the passkey's key on the account after a send. Tests wait on it.
    private(set) var linking: Task<Void, Never>?

    private let recovery: (any AccountRecovering)?
    private let passkey: PasskeySource
    private let links: PasskeyLinks
    var settleTries = 8
    var settleDelay: Duration = .seconds(1)
    /// The passkey's key from adding this iPhone, kept for the link after the send so the passkey is not asked twice.
    private var heldPasskey: (any DeviceKeys)?

    init(recovery: (any AccountRecovering)?, passkey: PasskeySource = .system, links: PasskeyLinks = PasskeyLinks()) {
        self.recovery = recovery
        self.passkey = passkey
        self.links = links
    }

    /// Reads the chain again. An unreadable chain leaves things as they were, so the app never guesses.
    func check() async {
        guard let state = await readState() else { return }
        needsThisIPhone = state == .canRestore || state == .cannotSign
    }

    /// Runs one signed step. When this iPhone is not on the account it is added first, and the step runs after, all in
    /// the same tap. A step that finds the key missing anyway adds it and runs once more.
    func signing<T>(_ step: () async throws -> T) async throws -> T {
        var added = false
        if needsThisIPhone {
            try await addThisIPhone()
            added = true
        }
        do {
            return try await step()
        } catch where !added && SignFailure.isThisIPhoneMissing(error) && recovery != nil {
            try await addThisIPhone()
            return try await step()
        }
    }

    /// Adds this iPhone's key with the passkey's key, or with the iCloud backup when the passkey cannot. Throws
    /// `passkeyNotOnAccount` when neither can, and the passkey's or Face ID's cancel when the user cancels.
    func addThisIPhone() async throws {
        guard let recovery else { throw RecoveryError.noAccount }
        let account = await recovery.accountName()
        if let key = try await passkey.key(account) {
            do {
                try await recovery.restore(with: key)
                if let account { links.linked(account) }
                return try await settled()
            } catch RecoveryError.passkeyNotOnAccount {
                heldPasskey = key
            }
        }
        guard await readState() == .canRestore else { throw RecoveryError.passkeyNotOnAccount }
        try await recovery.restore()
        try await settled()
    }

    /// Right after a passkey sign-in on an iPhone whose key is not on the account: adds it with the key that sign-in
    /// made, with no prompt at all. Anything else waits for the first send.
    func addThisIPhoneAfterSignIn() async {
        guard let recovery, let account = await recovery.accountName(), let key = try? await passkey.key(account) else { return }
        await check()
        guard needsThisIPhone else { return }
        do {
            try await recovery.restore(with: key)
            links.linked(account)
            try await settled()
        } catch {
            // Send tries again, with the backup too.
        }
    }

    /// After a send went through: puts the passkey's key on the account, once per account, in the background.
    func linkPasskeyLater() {
        guard recovery != nil, linking == nil else { return }
        linking = Task { await linkPasskey() }
    }

    func linkPasskey() async {
        guard let recovery, !needsThisIPhone, let account = await recovery.accountName(), links.isDue(account) else { return }
        links.tried(account)
        do {
            let key: (any DeviceKeys)?
            if let held = heldPasskey { key = held } else { key = try await passkey.key(account) }
            heldPasskey = nil
            guard let key else { return }
            _ = try await recovery.linkPasskey(key)
            links.linked(account)
        } catch {
            // Best effort: a cancelled sheet or a failed call tries again another day, and never touches the send.
        }
    }

    /// Waits for the chain to show this iPhone's key, so the send right after does not race it.
    private func settled() async throws {
        needsThisIPhone = false
        for attempt in 0..<settleTries {
            if let state = await recovery?.state(), state == .notBackedUp || state == .backedUp { return }
            if attempt + 1 < settleTries { try await Task.sleep(for: settleDelay) }
        }
    }

    /// One retry: `state()` is nil when an RPC call fails, and one failed call should not change anything.
    private func readState() async -> RecoveryState? {
        guard let recovery else { return nil }
        if let state = await recovery.state() { return state }
        return await recovery.state()
    }
}
