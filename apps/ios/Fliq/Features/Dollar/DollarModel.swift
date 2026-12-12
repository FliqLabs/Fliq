import Foundation
import Observation

@MainActor
@Observable
final class DollarModel {
    private(set) var balance: DollarBalance?
    private(set) var nairaRate: Double?
    private(set) var activity: [ActivityItem] = []

    let api: any DollarAPI
    private let fliq: any FliqAPI
    private let defaults: UserDefaults
    private static let balanceKey = "dollar.balance"

    init(api: any DollarAPI, fliq: any FliqAPI, defaults: UserDefaults = .standard) {
        self.api = api
        self.fliq = fliq
        self.defaults = defaults
        balance = defaults.data(forKey: Self.balanceKey).flatMap { try? JSONDecoder().decode(DollarBalance.self, from: $0) }
    }

    var available: TokenAmount { balance.flatMap { TokenAmount(decimalString: $0.usd) } ?? .zero }

    var nairaPerDollar: Double? { balance?.home.flatMap { Double($0.rate) } ?? nairaRate }

    /// "About ₦72,450 today", or nil until a rate is known: never a guess.
    var aboutNaira: String? {
        guard let rate = nairaPerDollar else { return nil }
        return "About \(Money.local(Money.estimate(available, at: rate), .ngn)) today"
    }

    func refresh() async {
        async let fresh = try? api.balance()
        async let rate = try? fliq.rate(.usdc, .ngn)
        async let history = try? fliq.activity()
        if let fresh = await fresh {
            balance = fresh
            defaults.set(try? JSONEncoder().encode(fresh), forKey: Self.balanceKey)
        }
        if let rate = await rate { nairaRate = rate.rate }
        if let history = await history { activity = history.items }
    }

    func forget() {
        balance = nil
        activity = []
        defaults.removeObject(forKey: Self.balanceKey)
    }
}
