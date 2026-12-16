import CryptoKit
import Foundation
import LocalAuthentication
import Security

/// This iPhone's own signing key for dollar sends, made in the Secure Enclave so it never leaves the phone.
/// The passkey approves it once; after that each send asks for Face ID (or the passcode) and nothing else, the way
/// Cash App and Monzo confirm a payment. Turnkey checks its stamp exactly as it checks the passkey's.
struct DeviceSendKey: Sendable {
    private static let service = "cash.fliq.device-send-key"
    private static let account = "dollar-sends"
    private static let activeKey = "fliq.deviceSendKey.active"

    let key: SecureEnclave.P256.Signing.PrivateKey

    /// Compressed P-256 public key in hex, as Turnkey stores API keys.
    var publicKeyHex: String { key.publicKey.compressedRepresentation.fliqHex }

    /// True once the passkey approved this key for this account's wallet.
    var isActive: Bool { UserDefaults.standard.string(forKey: Self.activeKey) == publicKeyHex }

    func markActive() { UserDefaults.standard.set(publicKeyHex, forKey: Self.activeKey) }

    static func forget() {
        UserDefaults.standard.removeObject(forKey: activeKey)
        SecItemDelete([kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: account] as CFDictionary)
    }

    /// The saved key, or a new one. Nil where there is no Secure Enclave (the simulator): sends use the passkey there.
    static func load() -> DeviceSendKey? {
        guard SecureEnclave.isAvailable else { return nil }
        if let data = savedData(), let key = try? SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: data) {
            return DeviceSendKey(key: key)
        }
        var error: Unmanaged<CFError>?
        guard let access = SecAccessControlCreateWithFlags(
            nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, [.privateKeyUsage, .userPresence], &error
        ), let key = try? SecureEnclave.P256.Signing.PrivateKey(accessControl: access) else { return nil }
        save(key.dataRepresentation)
        UserDefaults.standard.removeObject(forKey: activeKey)
        return DeviceSendKey(key: key)
    }

    /// Turnkey's X-Stamp over the exact body: Face ID runs here, inside the Secure Enclave signing.
    func stamp(_ body: String) throws -> String {
        let signature = try key.signature(for: Data(body.utf8))
        let stamp: [String: String] = [
            "publicKey": publicKeyHex,
            "scheme": "SIGNATURE_SCHEME_TK_API_P256",
            "signature": signature.derRepresentation.fliqHex,
        ]
        let json = try JSONSerialization.data(withJSONObject: stamp, options: [.sortedKeys])
        return json.fliqBase64URL()
    }

    private static func savedData() -> Data? {
        var item: CFTypeRef?
        let query = [
            kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: account,
            kSecReturnData: true, kSecMatchLimit: kSecMatchLimitOne,
        ] as CFDictionary
        guard SecItemCopyMatching(query, &item) == errSecSuccess else { return nil }
        return item as? Data
    }

    private static func save(_ data: Data) {
        let base = [kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: account] as [CFString: Any]
        SecItemDelete(base as CFDictionary)
        var item = base
        item[kSecValueData] = data
        item[kSecAttrAccessible] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        SecItemAdd(item as CFDictionary, nil)
    }
}

private extension Data {
    var fliqHex: String { map { String(format: "%02x", $0) }.joined() }

    func fliqBase64URL() -> String {
        base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}
