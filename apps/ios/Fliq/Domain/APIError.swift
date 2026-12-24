import Foundation

struct ErrorBody: Codable, Sendable, Equatable {
    struct Detail: Codable, Sendable, Equatable {
        let code: String
        let message: String
        /// With no_route on a cash-out: the most a payout partner takes right now, in USDC base units.
        var maxAmount: String? = nil

        var partnerMost: TokenAmount? {
            guard code == "no_route" else { return nil }
            return maxAmount.flatMap(Int64.init).map(TokenAmount.init(baseUnits:))
        }
    }

    let error: Detail
}

struct Refusal: Codable, Sendable, Equatable {
    let error: ErrorBody.Detail
    let attempted: Int
    let perPayoutCap: Int
    let dailyCap: Int
    let usedToday: Int
}

enum APIError: Error, Equatable {
    case refused(Refusal)
    case server(status: Int, ErrorBody.Detail)
    case unexpected(status: Int)
}
