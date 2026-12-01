import Foundation
import Security

/// Small Codable values in the Keychain, readable only while the device is unlocked.
struct Keychain: Sendable {
    let service: String

    func save<Value: Encodable>(_ value: Value, for key: String) throws {
        let data = try JSONEncoder().encode(value)
        let query = base(key)
        SecItemDelete(query as CFDictionary)
        var item = query
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        let status = SecItemAdd(item as CFDictionary, nil)
        guard status == errSecSuccess else { throw KeychainError(status: status) }
    }

    func load<Value: Decodable>(_ type: Value.Type, for key: String) -> Value? {
        read(type, for: key).value
    }

    /// The value and the Keychain's answer. Nil with errSecItemNotFound means there is none; nil with any other status,
    /// such as errSecInteractionNotAllowed on a locked phone, means it could not be read right now.
    func read<Value: Decodable>(_ type: Value.Type, for key: String) -> (value: Value?, status: OSStatus) {
        var query = base(key)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        guard status == errSecSuccess, let data = result as? Data else { return (nil, status) }
        return (try? JSONDecoder().decode(type, from: data), status)
    }

    func delete(_ key: String) {
        SecItemDelete(base(key) as CFDictionary)
    }

    private func base(_ key: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: key]
    }
}

struct KeychainError: Error, Equatable {
    let status: OSStatus
}
