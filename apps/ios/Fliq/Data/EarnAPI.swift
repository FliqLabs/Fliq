import Foundation

struct HTTPEarnAPI: EarnAPI {
    let client: HTTPClient

    private struct Move: Encodable {
        let product: String
        let direction: String
        let usd: String?
        let all: Bool?
    }

    func overview() async throws -> EarnOverview {
        try await client.send("GET", "earn")
    }

    func draftMove(product: String, direction: EarnDirection, usd: TokenAmount?, all: Bool) async throws -> DollarSendDraft {
        try await client.send(
            "POST", "earn/moves",
            body: Move(product: product, direction: direction.rawValue, usd: all ? nil : usd?.decimalString, all: all ? true : nil)
        )
    }
}

/// The sample build: two products at made-up rates, and moves that land at once.
actor FixtureEarnAPI: EarnAPI {
    private var held: [String: Int64] = ["kamino": 0, "jupiter": 0]
    private var putIn: Int64 = 0

    init(kamino: Int64 = 0) {
        held["kamino"] = kamino
        putIn = kamino > 0 ? kamino - 41_200 : 0
    }

    func overview() async throws -> EarnOverview {
        let rates = ["kamino": 0.0838, "jupiter": 0.0303]
        let total = held.values.reduce(0, +)
        let weighted = total > 0 ? held.reduce(0.0) { $0 + Double($1.value) * (rates[$1.key] ?? 0) } / Double(total) : 0
        func usd(_ units: Int64) -> String { TokenAmount(baseUnits: max(0, units)).decimalString }
        return EarnOverview(
            enabled: true,
            balanceUsd: usd(total),
            earnedUsd: usd(total - putIn),
            apy: String(format: "%.4f", weighted),
            perDayUsd: usd(Int64(Double(total) * weighted / 365)),
            products: [
                EarnProduct(
                    id: "kamino", name: "Kamino", description: "Lent on Kamino, Solana's largest lending market. Take it out anytime.",
                    apy: "0.0838", supplyApy: "0.0838", rewardsApy: "0.0000", balanceUsd: usd(held["kamino"] ?? 0), balanceKnown: true
                ),
                EarnProduct(
                    id: "jupiter", name: "Jupiter Lend", description: "Lent on Jupiter Lend. Take it out anytime.",
                    apy: "0.0303", supplyApy: "0.0276", rewardsApy: "0.0027", balanceUsd: usd(held["jupiter"] ?? 0), balanceKnown: true
                ),
            ]
        )
    }

    func draftMove(product: String, direction: EarnDirection, usd: TokenAmount?, all: Bool) async throws -> DollarSendDraft {
        let now = held[product] ?? 0
        let units = all ? now : usd?.baseUnits ?? 0
        if direction == .out, units > now { throw APIError.unexpected(status: 422) }
        held[product] = direction == .in ? now + units : now - units
        putIn += direction == .in ? units : -units
        let amount = TokenAmount(baseUnits: units).decimalString
        return DollarSendDraft(
            sendId: "sos_earn_demo", toName: product == "kamino" ? "Kamino" : "Jupiter Lend", usd: amount, feeUsd: "0.00",
            receive: .init(amount: amount, currency: "USD"),
            approval: DollarApproval(body: "{}", rpId: "fliq.cash", credentialIds: [])
        )
    }
}
