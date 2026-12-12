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

    private struct TopUp: Encodable {
        struct Kyc: Encodable {
            let fullName: String
            let birthDate: String
            let bvn: String?
            let nin: String?
        }

        let naira: String
        let kyc: Kyc?
    }

    private static let day: DateFormatter = {
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.timeZone = TimeZone(identifier: "UTC")
        format.dateFormat = "yyyy-MM-dd"
        return format
    }()

    func balance() async throws -> DollarBalance {
        try await client.send("GET", "balance")
    }

    func wallet() async throws -> MoneyWallet {
        try await client.send("GET", "money/wallet")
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

    func bankTopUp(naira: Int, identity: TopUpIdentity?) async throws -> BankTopUp {
        let kyc = identity.map {
            TopUp.Kyc(
                fullName: $0.fullName.trimmingCharacters(in: .whitespaces),
                birthDate: Self.day.string(from: $0.birthDate),
                bvn: $0.document == .bvn ? $0.number : nil,
                nin: $0.document == .nin ? $0.number : nil
            )
        }
        return try await client.send("POST", "topups/bank", body: TopUp(naira: String(naira), kyc: kyc))
    }

    func topUp(id: String) async throws -> BankTopUp {
        try await client.send("GET", "topups/\(id)")
    }

    func cashOut(id: String) async throws -> MoneyCashOut {
        try await client.send("GET", "money/cash-outs/\(id)")
    }
}

/// The sample-data build, with the values of spec/fixtures/dollar.*.json.
actor FixtureDollarAPI: DollarAPI {
    private var usd = TokenAmount(baseUnits: 50_000_000)
    /// The sample build stays on the NEAR vault unless a test asks for the dollar wallet.
    private let hasWallet: Bool

    init(hasWallet: Bool = false) {
        self.hasWallet = hasWallet
    }

    func wallet() async throws -> MoneyWallet {
        guard hasWallet else { throw APIError.unexpected(status: 404) }
        return MoneyWallet(address: "demo-wallet", balance: usd.decimalString, canReceive: true)
    }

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

    func topUp(id: String) async throws -> BankTopUp {
        BankTopUp(
            topupId: id, naira: "0", usd: "0.00", bankName: "Demo Bank", accountNumber: "0000000000",
            accountName: "fliq demo", payBy: .now.addingTimeInterval(30 * 60), state: .created
        )
    }

    func cashOut(id: String) async throws -> MoneyCashOut {
        MoneyCashOut(cashOutId: id, state: "settled", fiatReference: "demo")
    }

    func bankTopUp(naira: Int, identity: TopUpIdentity?) async throws -> BankTopUp {
        BankTopUp(
            topupId: "top_demo", naira: String(naira), usd: "0.00", bankName: "Demo Bank", accountNumber: "0000000000",
            accountName: "fliq demo", payBy: .now.addingTimeInterval(30 * 60)
        )
    }
}
