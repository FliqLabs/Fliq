import Foundation

/// Top-ups through the API: `GET /deposits/sources`, `POST /deposits` and `GET /deposits/{id}`.
struct HTTPDepositAPI: DepositAPI {
    let client: HTTPClient

    private struct SourceList: Decodable {
        struct Source: Decodable {
            let token: String
            let chain: String
            let group: String
            let minimum: String
            let etaSeconds: Int
            let direct: Bool
            let available: Bool
            let address: String?
        }

        let sources: [Source]
    }

    struct VaultDeposit: Decodable {
        let depositId: String
        let state: String
        let token: String
        let chain: String
        let address: String
        let memo: String?
        /// True once anything reached the address. Missing from servers older than 5 Dec.
        var used: Bool?
        let minimum: String
        let fee: String
        let etaSeconds: Int
        let reservedUntil: Date
        let received: String?
        let landed: String?
        let seenAt: Date?
        let bridgingAt: Date?
        let landedAt: Date?
        /// Missing from servers older than 20 Nov.
        var bankWebhookUrl: String?
    }

    private struct DepositRequest: Encodable {
        let token: String
        let chain: String
        let amount: String
        var via: String?
        var to: String?
    }

    func sources() async throws -> [DepositSource] {
        let list: SourceList = try await client.send("GET", "deposits/sources")
        return list.sources.compactMap { source in
            guard let group = DepositSource.Group(rawValue: source.group) else { return nil }
            return DepositSource(
                tokenId: source.token, chainId: source.chain, group: group,
                minimum: TokenAmount(decimalString: source.minimum) ?? TokenAmount(roundingUp: source.minimum), etaSeconds: source.etaSeconds,
                available: source.available, address: source.address
            )
        }
    }

    func reserve(_ source: DepositSource, vault: String) async throws -> DepositAddress {
        if source.isDirect {
            return DepositAddress(
                source: source, address: source.address ?? vault, minimum: source.minimum ?? .zero, fee: .zero,
                reservedUntil: .distantFuture, estimatedSeconds: source.etaSeconds, isDemo: false
            )
        }
        // The address takes any amount from its minimum up, so the smallest top-up is what gets quoted.
        let amount = (source.minimum ?? TokenAmount(baseUnits: TokenAmount.base)).decimalString
        let request = DepositRequest(token: source.tokenId, chain: source.chainId, amount: amount, via: source.fromBank ? "bank" : nil, to: source.toWallet ? "wallet" : nil)
        var attempt = 0
        while true {
            attempt += 1
            do {
                return Self.address(try await reserveOnce(request), source: source)
            } catch APIError.server(let status, _) where status == 409 && attempt == 1 {
                // The key's address took a transfer before this reply came back, so the API will not hand it out
                // again. A new key reserves a new address.
                continue
            } catch APIError.server(let status, let error) where status == 503 || status == 400 {
                throw DepositUnavailable(message: error.message)
            }
        }
    }

    /// One key for every try: if an earlier try got through unseen, the API hands back that same address, as long as
    /// nothing has reached it yet.
    private func reserveOnce(_ request: DepositRequest) async throws -> VaultDeposit {
        let headers = ["Idempotency-Key": UUID().uuidString]
        return try await Retry.run(delays: client.retryDelays, shouldRetry: Self.isWorthAskingAgain) {
            try await client.send("POST", "deposits", body: request, headers: headers)
        }
    }

    /// Reserving moves no money, so it is tried again after a dropped connection, a server fault, or NEAR Intents
    /// turning the quote down, which it often takes back a moment later.
    static func isWorthAskingAgain(_ result: Result<VaultDeposit, any Error>) -> Bool {
        guard case .failure(let error) = result else { return false }
        switch error {
        case APIError.server(let status, let detail):
            return status >= 500 || (status == 400 && detail.code == "invalid_request" && detail.message.hasPrefix("NEAR Intents"))
        case APIError.unexpected(let status):
            return status >= 500
        default:
            return Retry.isNetworkFailure(error)
        }
    }

    func status(of deposit: DepositAddress) async throws -> DepositStatus {
        guard let id = deposit.depositId else {
            return DepositStatus(stage: .waiting, received: nil, seenAt: nil, bridgingAt: nil, landedAt: nil)
        }
        let live: VaultDeposit = try await client.send("GET", "deposits/\(id)")
        return Self.status(live)
    }

    static func address(_ deposit: VaultDeposit, source: DepositSource) -> DepositAddress {
        DepositAddress(
            source: source, depositId: deposit.depositId, address: deposit.address, memo: deposit.memo,
            minimum: TokenAmount(decimalString: deposit.minimum) ?? TokenAmount(roundingUp: deposit.minimum) ?? .zero,
            fee: TokenAmount(decimalString: deposit.fee) ?? .zero,
            reservedUntil: deposit.reservedUntil, estimatedSeconds: deposit.etaSeconds, isDemo: false,
            bankWebhookURL: deposit.bankWebhookUrl.flatMap(URL.init(string:))
        )
    }

    func reportBankOrder(_ report: BankOrderReport, for deposit: DepositAddress) async throws {
        guard let id = deposit.depositId else { return }
        let _: VaultDeposit = try await client.send("POST", "deposits/\(id)/bank-order", body: report)
    }

    static func status(_ deposit: VaultDeposit) -> DepositStatus {
        let stage: DepositStatus.Stage = switch deposit.state {
        case "seen": .seen
        case "underpaid": .underpaid
        case "bridging": .bridging
        case "landed": .landed
        case "refunded": .refunded
        case "expired": .expired
        case "failed": .failed
        default: .waiting
        }
        return DepositStatus(
            stage: stage, received: deposit.received.flatMap { TokenAmount(decimalString: $0) ?? TokenAmount(roundingDown: $0) },
            seenAt: deposit.seenAt, bridgingAt: deposit.bridgingAt, landedAt: deposit.landedAt,
            landed: deposit.landed.flatMap(TokenAmount.init(decimalString:)),
            reportedUsed: deposit.used ?? false
        )
    }
}
