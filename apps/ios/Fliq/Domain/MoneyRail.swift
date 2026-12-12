import Foundation

/// Where an account's money lives: the NEAR vault, or the dollar wallet made at passkey signup.
enum MoneyRail: String, Sendable {
    case vault
    case dollar

    private static let key = "money.rail"

    static func stored(_ defaults: UserDefaults = .standard) -> MoneyRail {
        defaults.string(forKey: key).flatMap(MoneyRail.init(rawValue:)) ?? .vault
    }

    func store(_ defaults: UserDefaults = .standard) {
        defaults.set(rawValue, forKey: Self.key)
    }

    static func forget(_ defaults: UserDefaults = .standard) {
        defaults.removeObject(forKey: key)
    }
}
