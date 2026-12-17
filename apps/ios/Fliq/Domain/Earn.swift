import Foundation

/// `GET /earn`: dollars lent to Solana lending protocols from the user's own wallet, with live rates.
/// Rates are yearly fractions as strings ("0.0838" is 8.38%).
struct EarnOverview: Codable, Sendable, Equatable {
    let enabled: Bool
    let balanceUsd: String
    let earnedUsd: String
    let apy: String
    let perDayUsd: String
    let products: [EarnProduct]

    var balance: TokenAmount { TokenAmount(decimalString: balanceUsd) ?? .zero }
    var hasMoney: Bool { balance > .zero }
    /// The best rate on offer, for the Home card before anything is put in.
    var bestApy: String? { products.max { $0.rate < $1.rate }?.apy }
}

struct EarnProduct: Codable, Sendable, Equatable, Identifiable, Hashable {
    let id: String
    let name: String
    let description: String
    let apy: String
    let supplyApy: String
    let rewardsApy: String
    let balanceUsd: String
    let balanceKnown: Bool

    var rate: Double { Double(apy) ?? 0 }
    var balance: TokenAmount { TokenAmount(decimalString: balanceUsd) ?? .zero }
    var hasRewards: Bool { (Double(rewardsApy) ?? 0) > 0 }
}

enum EarnDirection: String, Sendable, Hashable {
    case `in`, out
}

enum EarnRate {
    /// "8.38%" from "0.0838".
    static func percent(_ fraction: String) -> String {
        let value = (Double(fraction) ?? 0) * 100
        return value.formatted(.number.precision(.fractionLength(2)).locale(Locale(identifier: "en_US"))) + "%"
    }
}

protocol EarnAPI: Sendable {
    func overview() async throws -> EarnOverview
    /// Drafted like a dollar send: approve it with `DollarTransfers.approve`, then follow it with `sendStatus`.
    func draftMove(product: String, direction: EarnDirection, usd: TokenAmount?, all: Bool) async throws -> DollarSendDraft
}
