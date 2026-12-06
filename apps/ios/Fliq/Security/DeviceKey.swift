import CryptoKit
import Foundation
import LocalAuthentication
import Security

/// The ed25519 key that owns the user's NEAR account. A passkey cannot be this key: passkeys are
/// P-256 and NEAR access keys are ed25519. The key is made on the phone and never leaves it.
protocol DeviceKeys: Sendable {
    /// The public half as NEAR writes it, `ed25519:<base58>`. The key is made on first use.
    func publicKey() throws -> String
    /// Asks for Face ID or the passcode, then signs with the private half.
    func sign(_ message: Data, reason: String) throws -> Data
    /// Signs several messages behind one Face ID prompt.
    func sign(_ messages: [Data], reason: String) throws -> [Data]
    /// Signs a step the user started with a Face ID a moment ago, such as putting their passkey's key on the account
    /// right after a send. Reuses that Face ID when it is recent, so the user is not asked twice. Otherwise asks again.
    func signFollowUp(_ message: Data, reason: String) throws -> Data
}

extension DeviceKeys {
    func sign(_ message: Data, reason: String) throws -> Data { throw KeychainError(status: errSecUnimplemented) }
    func sign(_ messages: [Data], reason: String) throws -> [Data] { try messages.map { try sign($0, reason: reason) } }
    func signFollowUp(_ message: Data, reason: String) throws -> Data { try sign(message, reason: reason) }
}

/// Signs every message as a follow-up. Used only to put the passkey's key on the account just after a send.
struct FollowUpKeys: DeviceKeys {
    let base: any DeviceKeys

    func publicKey() throws -> String { try base.publicKey() }
    func sign(_ message: Data, reason: String) throws -> Data { try base.signFollowUp(message, reason: reason) }
}

struct KeychainDeviceKeys: DeviceKeys {
    var service = "cash.fliq.near-key"

    private var publicStore: Keychain { Keychain(service: service) }

    func publicKey() throws -> String {
        let saved = publicStore.read(String.self, for: "public")
        let privateStatus = privateItemStatus()
        switch Self.next(publicStatus: saved.value == nil ? saved.status : errSecSuccess, privateStatus: privateStatus) {
        case .use:
            if let key = saved.value { return key }
            throw KeychainError(status: saved.status)
        case .refuse:
            throw KeychainError(status: saved.status == errSecItemNotFound || saved.value != nil ? privateStatus : saved.status)
        case .make:
            let key = Curve25519.Signing.PrivateKey()
            try savePrivate(key.rawRepresentation)
            let encoded = NEARKey.encode(key.publicKey.rawRepresentation)
            try publicStore.save(encoded, for: "public")
            return encoded
        }
    }

    enum Next: Equatable { case use, make, refuse }

    /// What to do with the Keychain as it answers right now. The saved key is the one on the account, so a Keychain
    /// that cannot be read, such as on a locked phone when iOS wakes the app in the background, never leads to a new
    /// key. A new pair is made only when the Keychain says outright that the private half is gone: with no private
    /// half nothing can be signed, so a public half left behind is useless, and a new key that the backup or passkey
    /// adds is the only way back.
    static func next(publicStatus: OSStatus, privateStatus: OSStatus) -> Next {
        if privateStatus == errSecItemNotFound, publicStatus == errSecSuccess || publicStatus == errSecItemNotFound { return .make }
        if publicStatus == errSecSuccess { return .use }
        return .refuse
    }

    /// True when the private half is in this iPhone's Keychain. For tests.
    var hasPrivateHalf: Bool { privateItemStatus() == errSecSuccess }

    /// Whether the private half is there, without Face ID: its attributes only, never its data.
    private func privateItemStatus() -> OSStatus {
        let context = LAContext()
        context.interactionNotAllowed = true
        var query = privateQuery
        query[kSecReturnAttributes as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        query[kSecUseAuthenticationContext as String] = context
        var result: AnyObject?
        return SecItemCopyMatching(query as CFDictionary, &result)
    }

    /// The Keychain releases the private key only after Face ID or the device passcode.
    func sign(_ message: Data, reason: String) throws -> Data {
        try sign([message], reason: reason)[0]
    }

    func sign(_ messages: [Data], reason: String) throws -> [Data] {
        let context = LAContext()
        let signatures = try sign(messages, reason: reason, context: context)
        LastApproval.shared.keep(context)
        return signatures
    }

    /// The Face ID of the last signature, if it was less than a minute ago. A follow-up never refreshes it, so one
    /// Face ID covers at most one follow-up window.
    func signFollowUp(_ message: Data, reason: String) throws -> Data {
        let context = LastApproval.shared.take() ?? LAContext()
        return try sign([message], reason: reason, context: context)[0]
    }

    private func sign(_ messages: [Data], reason: String, context: LAContext) throws -> [Data] {
        context.localizedReason = reason
        var query = privateQuery
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        query[kSecUseAuthenticationContext as String] = context
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        guard status == errSecSuccess, let raw = result as? Data else { throw KeychainError(status: status) }
        let key = try Curve25519.Signing.PrivateKey(rawRepresentation: raw)
        return try messages.map { try key.signature(for: $0) }
    }

    private func savePrivate(_ raw: Data) throws {
        var error: Unmanaged<CFError>?
        guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, .userPresence, &error) else {
            throw KeychainError(status: errSecParam)
        }
        // Never deletes: a private half already there is the account's key, and SecItemAdd refuses to replace it.
        var item = privateQuery
        item[kSecValueData as String] = raw
        item[kSecAttrAccessControl as String] = access
        let status = SecItemAdd(item as CFDictionary, nil)
        guard status == errSecSuccess else { throw KeychainError(status: status) }
    }

    private var privateQuery: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: "private"]
    }
}

/// The Keychain context of the last Face ID that released this iPhone's key. Taken once, within a minute.
final class LastApproval: @unchecked Sendable {
    static let shared = LastApproval()
    static let window: TimeInterval = 60

    private let lock = NSLock()
    private var context: LAContext?
    private var at = Date.distantPast

    func keep(_ context: LAContext, now: Date = .now) {
        lock.withLock { self.context = context; at = now }
    }

    func take(now: Date = .now) -> LAContext? {
        lock.withLock {
            defer { context = nil }
            return now.timeIntervalSince(at) < Self.window ? context : nil
        }
    }
}

enum NEARKey {
    static func encode(_ publicKey: Data) -> String {
        "ed25519:" + base58(publicKey)
    }

    private static let alphabet = Array("123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz")

    /// The raw 32 bytes of an `ed25519:<base58>` key.
    static func decode(_ encoded: String) -> Data? {
        guard encoded.hasPrefix("ed25519:"), let raw = base58Decode(String(encoded.dropFirst("ed25519:".count))) else { return nil }
        return raw.count == 32 ? raw : nil
    }

    /// Any base58 string, such as a block hash.
    static func base58Decode(_ encoded: String) -> Data? {
        var bytes: [UInt8] = []
        for character in encoded {
            guard var carry = alphabet.firstIndex(of: character) else { return nil }
            for index in bytes.indices {
                carry += Int(bytes[index]) * 58
                bytes[index] = UInt8(carry & 0xFF)
                carry >>= 8
            }
            while carry > 0 {
                bytes.append(UInt8(carry & 0xFF))
                carry >>= 8
            }
        }
        let zeros = encoded.prefix { $0 == "1" }.count
        return Data(repeating: 0, count: zeros) + Data(bytes.reversed())
    }

    static func base58(_ bytes: Data) -> String {
        var digits: [Int] = []
        for byte in bytes {
            var carry = Int(byte)
            for index in digits.indices {
                carry += digits[index] << 8
                digits[index] = carry % 58
                carry /= 58
            }
            while carry > 0 {
                digits.append(carry % 58)
                carry /= 58
            }
        }
        let zeros = bytes.prefix { $0 == 0 }.count
        return String(repeating: "1", count: zeros) + String(digits.reversed().map { alphabet[$0] })
    }
}
