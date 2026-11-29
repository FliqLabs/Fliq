import Foundation

struct Fees: Codable, Sendable, Equatable {
    let provider: Int
    let network: Int
    let total: Int
}

struct Route: Codable, Sendable, Equatable {
    enum Status: String, Codable, Sendable {
        case live, stale, paused
    }

    let provider: ProviderID
    let status: Status
    let rate: Double?
    let ageSeconds: Int?
    let routed: Bool?
    var etaSeconds: Int?
    var onTimePercent: Int?
}

struct Quote: Codable, Sendable, Equatable {
    let quoteId: String
    let token: Token
    let currency: Currency
    let amount: TokenAmount
    let rateBeforeFees: Double
    let fees: Fees
    let rate: Double
    let receive: Int
    let provider: ProviderID
    let bestOf: Int
    let routes: [Route]
    let expiresIn: Int
    var etaSeconds: Int?
    var savingVsNext: Int?
    /// NEAR Intents routes only, in token base units: the most the vault pays, the provider's capped network fee included.
    var totalDebit: String?
    /// The most the payer can send, in token base units, once those fees are kept back. Missing when the vault was not read.
    var maxAmount: String?

    var debit: TokenAmount? { totalDebit.flatMap(Int64.init).map(TokenAmount.init(baseUnits:)) }
    var mostSendable: TokenAmount? { maxAmount.flatMap(Int64.init).map(TokenAmount.init(baseUnits:)) }
}

struct QuoteRequest: Codable, Sendable, Equatable {
    let token: Token
    let currency: Currency
    let amount: TokenAmount
}
