import Foundation

struct HTTPDollarAPI: DollarAPI {
    let client: HTTPClient

    private struct Draft: Encodable {
        let to: [String: String]
        let usd: String
    }

    private struct Approve: Encodable {
        let stamp: String
    }

    func balance() async throws -> DollarBalance {
        try await client.send("GET", "balance")
    }

    func draftSend(to recipient: DollarRecipient, usd: TokenAmount) async throws -> DollarSendDraft {
        let to: [String: String] = switch recipient {
        case .person(let handle): ["person": handle]
        case .bank(let recipientId): ["recipient_id": recipientId]
        }
        return try await client.send("POST", "sends/dollars", body: Draft(to: to, usd: usd.decimalString))
    }

    func approveSend(id: String, stamp: String) async throws -> DollarSendResult {
        try await client.send("POST", "sends/\(id)/approve", body: Approve(stamp: stamp))
    }

    func bankTopUp(naira: Int) async throws -> BankTopUp {
        try await client.send("POST", "topups/bank", body: ["naira": String(naira)])
    }
}

/// The sample-data build, with the values of spec/fixtures/dollar.*.json.
actor FixtureDollarAPI: DollarAPI {
    private var usd = TokenAmount(baseUnits: 50_000_000)

    func balance() async throws -> DollarBalance {
        DollarBalance(usd: usd.decimalString, onTheWayUsd: "0.00", home: nil)
    }

    func draftSend(to recipient: DollarRecipient, usd amount: TokenAmount) async throws -> DollarSendDraft {
        guard amount <= usd else { throw APIError.unexpected(status: 422) }
        let name = switch recipient {
        case .person: "Tobi A."
        case .bank: "Ada Obi"
        }
        return DollarSendDraft(
            sendId: "sos_01m9kd2x4c8t7q6n5r3w2y1z0a", toName: name, usd: amount.decimalString, feeUsd: "0.00",
            receive: .init(amount: amount.decimalString, currency: "USD"),
            approval: DollarApproval(body: "{}", rpId: "fliq.cash", credentialIds: [])
        )
    }

    func approveSend(id: String, stamp: String) async throws -> DollarSendResult {
        DollarSendResult(sendId: id, state: .sending)
    }

    func bankTopUp(naira: Int) async throws -> BankTopUp {
        BankTopUp(
            topupId: "top_demo", naira: String(naira), usd: "0.00", bankName: "Demo Bank", accountNumber: "0000000000",
            accountName: "fliq demo", payBy: .now.addingTimeInterval(30 * 60)
        )
    }
}
