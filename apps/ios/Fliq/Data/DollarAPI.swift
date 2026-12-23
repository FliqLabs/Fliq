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

    private struct KycReply: Decodable {
        let status: KycStatus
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

    func plan() async throws -> PlanOverview {
        try await client.send("GET", "plan")
    }

    func buyPlus() async throws -> PlusPurchase {
        try await client.send("POST", "plan/plus")
    }

    func draftSend(to recipient: DollarRecipient, usd: TokenAmount) async throws -> DollarSendDraft {
        let to: [String: String] = switch recipient {
        case .person(let handle): ["person": handle]
        case .bank(let recipientId): ["recipient_id": recipientId]
        case .wallet(let address, let chain): chain == "solana" ? ["address": address] : ["address": address, "chain": chain]
        }
        return try await client.send("POST", "sends/dollars", body: Draft(to: to, usd: usd.decimalString))
    }

    func renewSend(id: String) async throws -> DollarSendRenewal {
        try await client.send("POST", "sends/\(id)/renew")
    }

    func approveSend(id: String, stamp: String) async throws -> DollarSendResult {
        try await client.send("POST", "sends/\(id)/approve", body: Approve(stamp: stamp))
    }

    func sendStatus(id: String) async throws -> DollarSendStatus {
        try await client.send("GET", "money/sends/\(id)")
    }

    private struct DeviceApprove: Encodable {
        let deviceStamp: String
    }

    private struct DeviceKeyRequest: Encodable {
        let publicKey: String
        let name: String
    }

    func approveSend(id: String, deviceStamp: String) async throws -> DollarSendResult {
        try await client.send("POST", "sends/\(id)/approve", body: DeviceApprove(deviceStamp: deviceStamp))
    }

    func startDeviceKey(publicKey: String) async throws -> DeviceKeyState {
        try await client.send("POST", "money/device-keys", body: DeviceKeyRequest(publicKey: publicKey, name: "iPhone"))
    }

    func approveDeviceKey(id: String, stamp: String) async throws -> DeviceKeyState {
        try await client.send("POST", "money/device-keys/\(id)/approve", body: Approve(stamp: stamp))
    }

    func bankTopUp(naira: Int, identity: TopUpIdentity?) async throws -> BankTopUp {
        try await client.send("POST", "topups/bank", body: TopUp(naira: String(naira), kyc: identity.map(Self.kyc)))
    }

    func kycStatus() async throws -> KycStatus {
        let reply: KycReply = try await client.send("GET", "kyc")
        return reply.status
    }

    func saveKyc(_ identity: TopUpIdentity) async throws {
        let _: KycReply = try await client.send("PUT", "kyc", body: Self.kyc(identity))
    }

    func walletOptions() async throws -> PasskeyOptions {
        try await client.send("POST", "money/wallet/options")
    }

    func createWallet(challengeId: String, credential: Data) async throws -> MoneyWallet {
        try await client.sendPasskey("money/wallet", challengeId: challengeId, credential: credential)
    }

    private static func kyc(_ identity: TopUpIdentity) -> TopUp.Kyc {
        TopUp.Kyc(
            fullName: identity.fullName,
            birthDate: day.string(from: identity.birthDate),
            bvn: identity.document == .bvn ? identity.number : nil,
            nin: identity.document == .nin ? identity.number : nil
        )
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
    private var usd: TokenAmount
    private var boughtPlus = ProcessInfo.processInfo.arguments.contains("--plus")
    /// The sample build stays on the NEAR vault unless a test asks for the dollar wallet.
    private var hasWallet: Bool
    private var kyc: KycStatus

    init(hasWallet: Bool = false, kyc: KycStatus = .required, usd: TokenAmount = TokenAmount(baseUnits: 50_000_000)) {
        self.usd = usd
        self.hasWallet = hasWallet
        self.kyc = kyc
    }

    func kycStatus() async throws -> KycStatus { kyc }

    func saveKyc(_ identity: TopUpIdentity) async throws {
        kyc = .done
    }

    func walletOptions() async throws -> PasskeyOptions {
        PasskeyOptions(
            challengeId: "chl_demo",
            options: .init(challenge: "ZGVtbw", rp: .init(id: "fliq.cash", name: "fliq"), user: .init(id: "dXNy", name: "fliq"), timeout: 60_000)
        )
    }

    func createWallet(challengeId: String, credential: Data) async throws -> MoneyWallet {
        try await Task.sleep(for: .seconds(1.5))
        hasWallet = true
        return MoneyWallet(address: "demo-wallet", balance: usd.decimalString, canReceive: true)
    }

    func wallet() async throws -> MoneyWallet {
        guard hasWallet else { throw APIError.unexpected(status: 404) }
        return MoneyWallet(address: "demo-wallet", balance: usd.decimalString, canReceive: true)
    }

    func balance() async throws -> DollarBalance {
        DollarBalance(usd: usd.decimalString, onTheWayUsd: "0.00", home: nil)
    }

    /// Free until Plus is bought once in this run; `--plus` starts on it.
    func plan() async throws -> PlanOverview {
        try FixtureClient().load(boughtPlus ? "plan.plus" : "plan.free")
    }

    func buyPlus() async throws -> PlusPurchase {
        boughtPlus = true
        return try FixtureClient().load("plus.purchase")
    }

    func draftSend(to recipient: DollarRecipient, usd amount: TokenAmount) async throws -> DollarSendDraft {
        guard amount <= usd else { throw APIError.unexpected(status: 422) }
        let name = switch recipient {
        case .person: "Tobi A."
        case .bank: "DARA OKONKWO"
        case .wallet(let address, _): "\(address.prefix(4))…\(address.suffix(4))"
        }
        var receive = DollarSendDraft.Receive(amount: amount.decimalString, currency: "USD")
        var cashOutId: String?
        if case .bank = recipient {
            receive = .init(amount: String(Int(Double(amount.baseUnits) / 1_000_000 * 1376.32)), currency: "NGN")
            cashOutId = "sco_demo_\(UUID().uuidString.prefix(6))"
        }
        return DollarSendDraft(
            sendId: "sos_01m9kd2x4c8t7q6n5r3w2y1z0a", toName: name, usd: amount.decimalString, feeUsd: "0.00",
            receive: receive, cashOutId: cashOutId,
            approval: DollarApproval(body: "{}", rpId: "fliq.cash", credentialIds: [])
        )
    }

    func renewSend(id: String) async throws -> DollarSendRenewal {
        DollarSendRenewal(sendId: id, approval: DollarApproval(body: "{}", rpId: "fliq.cash", credentialIds: []))
    }

    func approveSend(id: String, stamp: String) async throws -> DollarSendResult {
        // `--slow-approve` takes longer than the send animation and `--refused-sends` is turned down during it.
        let arguments = ProcessInfo.processInfo.arguments
        if arguments.contains("--slow-approve") { try await Task.sleep(for: .seconds(9)) }
        if arguments.contains("--refused-sends") {
            try await Task.sleep(for: .seconds(1.5))
            throw APIError.unexpected(status: 503)
        }
        return DollarSendResult(sendId: id, state: .sending)
    }

    func sendStatus(id: String) async throws -> DollarSendStatus {
        // `--slow-sends` never confirms and `--failed-sends` fails, for walking those screens.
        let arguments = ProcessInfo.processInfo.arguments
        let state = arguments.contains("--slow-sends") ? "submitted" : arguments.contains("--failed-sends") ? "failed" : "confirmed"
        return DollarSendStatus(sendId: id, state: state, signature: "demo")
    }

    func topUp(id: String) async throws -> BankTopUp {
        BankTopUp(
            topupId: id, naira: "0", usd: "0.00", bankName: "Demo Bank", accountNumber: "0000000000",
            accountName: "fliq demo", payBy: .now.addingTimeInterval(30 * 60), state: .created
        )
    }

    func cashOut(id: String) async throws -> MoneyCashOut {
        let arguments = ProcessInfo.processInfo.arguments
        let state = arguments.contains("--slow-sends") ? "paying_out" : arguments.contains("--failed-sends") ? "refunded" : "settled"
        return MoneyCashOut(cashOutId: id, state: state, fiatReference: state == "settled" ? "demo" : nil)
    }

    func bankTopUp(naira: Int, identity: TopUpIdentity?) async throws -> BankTopUp {
        BankTopUp(
            topupId: "top_demo", naira: String(naira), usd: "0.00", bankName: "Demo Bank", accountNumber: "0000000000",
            accountName: "fliq demo", payBy: .now.addingTimeInterval(30 * 60)
        )
    }
}
