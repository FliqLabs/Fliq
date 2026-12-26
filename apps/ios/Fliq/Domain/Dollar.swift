import Foundation

/// The dollar app (ADR 0002): one dollar balance, behind `FliqDollarApp`. Shapes follow spec/openapi.yaml.
struct DollarBalance: Codable, Sendable, Equatable {
    struct Home: Codable, Sendable, Equatable {
        let currency: String
        let rate: String
    }

    let usd: String
    let onTheWayUsd: String
    let home: Home?
}

/// The exact request the passkey signs. One changed byte and Turnkey refuses the stamp.
struct DollarApproval: Codable, Sendable, Equatable {
    let body: String
    let rpId: String
    let credentialIds: [String]
}

struct DollarSendDraft: Codable, Sendable, Equatable {
    struct Receive: Codable, Sendable, Equatable {
        let amount: String
        let currency: String
    }

    let sendId: String
    let toName: String
    let usd: String
    let feeUsd: String
    let receive: Receive
    /// Set for a send to a bank account: the cash-out to follow after approval.
    var cashOutId: String?
    /// Set for a send to another network: the NEAR Intents crossing to follow with GET /sends/{id}.
    var crossingId: String?
    let approval: DollarApproval
    /// When this iPhone got it: what there is to sign goes stale in about 30 seconds.
    var receivedAt = Date.now

    private enum CodingKeys: String, CodingKey {
        case sendId, toName, usd, feeUsd, receive, cashOutId, crossingId, approval
    }
}

/// The same send with something fresh to sign.
struct DollarSendRenewal: Codable, Sendable, Equatable {
    let sendId: String
    let approval: DollarApproval
}

/// A dollar cash-out to a bank, as the partner reports it.
struct MoneyCashOut: Codable, Sendable, Equatable {
    let cashOutId: String
    let state: String
    let fiatReference: String?

    var payoutState: PayoutState {
        switch state {
        case "funding": .depositSeen
        case "with_provider": .withProvider
        case "paying_out": .payingOut
        case "settled": .settled
        case "refunding": .refunding
        case "refunded": .refunded
        case "failed": .failed
        case "expired": .expired
        default: .created
        }
    }
}

struct DollarSendResult: Codable, Sendable, Equatable {
    enum State: String, Codable, Sendable {
        case sending, done, failed
    }

    let sendId: String
    let state: State
}

/// `POST /money/device-keys`: pending with the request the passkey approves, or active.
struct DeviceKeyState: Codable, Sendable, Equatable {
    let deviceKeyId: String
    let state: String
    let approval: DollarApproval?

    var isActive: Bool { state == "active" }
}

/// `GET /money/sends/{id}`: prepared, submitted, confirmed or failed, with the Solana signature once sent.
struct DollarSendStatus: Codable, Sendable, Equatable {
    let sendId: String
    let state: String
    let signature: String?

    var isConfirmed: Bool { state == "confirmed" }
    var isFailed: Bool { state == "failed" }
}

/// A fliq person by handle, a saved bank account by its recipient id, or any Solana wallet address.
enum DollarRecipient: Sendable, Hashable {
    case person(String)
    case bank(recipientId: String)
    /// A wallet address on `chain`, as GET /sends/networks names it. Solana sends straight from the wallet.
    case wallet(address: String, chain: String = "solana")
}

/// The dollar wallet. Its address is never shown as a chain address.
struct MoneyWallet: Codable, Sendable, Equatable {
    let address: String
    let balance: String
    let canReceive: Bool
}

/// Who the person is, asked once before the first naira top-up. The partner keeps it encrypted.
struct TopUpIdentity: Sendable, Equatable {
    enum Document: String, Sendable, CaseIterable {
        case bvn, nin
    }

    var firstName: String
    var lastName: String
    var birthDate: Date
    var document: Document
    var number: String

    /// As the bank has it: first name, then last name.
    var fullName: String {
        [firstName, lastName].map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }.joined(separator: " ")
    }

    var isComplete: Bool {
        !firstName.trimmingCharacters(in: .whitespaces).isEmpty && !lastName.trimmingCharacters(in: .whitespaces).isEmpty
            && number.count == 11 && number.allSatisfy(\.isNumber)
    }
}

struct BankTopUp: Codable, Sendable, Equatable {
    enum State: String, Codable, Sendable {
        case created
        case paidIn = "paid_in"
        case delivered, refunding, refunded, expired, failed
        /// A state this build doesn't know yet. Treated as still moving, so the screen keeps watching.
        case unknown

        var isOpen: Bool { self == .created || self == .paidIn || self == .refunding || self == .unknown }

        init(from decoder: Decoder) throws {
            self = State(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .unknown
        }
    }

    let topupId: String
    let naira: String
    let usd: String
    let bankName: String
    let accountNumber: String
    let accountName: String
    let payBy: Date
    var state: State?
    /// "review": the bank partner has the naira and is checking the payment before it sends the dollars.
    var hold: String? = nil
    /// Why the naira was sent back, when the partner says so: payer_mismatch or payer_unverified.
    var refundReason: String? = nil

    /// Received and held: it ends with the dollars landing or the naira going back, and can take days.
    var isBeingChecked: Bool { hold == "review" && state == .paidIn }

    /// Sent back because the transfer did not come from a bank account in the person's own name.
    var wrongPayer: Bool { refundReason == "payer_mismatch" || refundReason == "payer_unverified" }
}

/// How long money takes, said the same way on every screen. Measured on live transfers in December 2026: the bank
/// partner lands a deposit about a minute after the naira reaches it, and pays a cash-out in under two minutes.
enum MoneyTiming {
    static let usual = "Usually within 2 minutes"
    static let deposit = "Most deposits are in your balance within 2 minutes of your transfer."
    static let checkedOutcome = "It will arrive in your balance or go back to the bank account you paid from. Don't pay again."
    static let wrongPayer = "It came from a bank account that is not in your name. Pay from an account in your own name, the one on your ID."
    static let sentBack = "It could not be completed, so it went back to the bank account you paid from."
}

protocol DollarAPI: Sendable {
    func balance() async throws -> DollarBalance
    /// Throws a 404 when the account has no dollar wallet, so the app stays on the NEAR vault.
    func wallet() async throws -> MoneyWallet
    /// Covered sends left, points and what fliq Plus offers.
    func plan() async throws -> PlanOverview
    /// The payment that buys Plus, approved like any send.
    func buyPlus() async throws -> PlusPurchase
    func draftSend(to: DollarRecipient, usd: TokenAmount) async throws -> DollarSendDraft
    /// The same send, ready to sign again: who is paid, how much and the fee don't change.
    func renewSend(id: String) async throws -> DollarSendRenewal
    func approveSend(id: String, stamp: String) async throws -> DollarSendResult
    /// The same, signed by this iPhone's key after Face ID instead of the passkey.
    func approveSend(id: String, deviceStamp: String) async throws -> DollarSendResult
    /// Adding this iPhone's key: the passkey approves `approval` once, then sends need only Face ID.
    func startDeviceKey(publicKey: String) async throws -> DeviceKeyState
    func approveDeviceKey(id: String, stamp: String) async throws -> DeviceKeyState
    /// Where an approved send is: submitted until Solana confirms it, then confirmed or failed.
    func sendStatus(id: String) async throws -> DollarSendStatus
    func bankTopUp(naira: Int, identity: TopUpIdentity?) async throws -> BankTopUp
    func topUp(id: String) async throws -> BankTopUp
    func cashOut(id: String) async throws -> MoneyCashOut
    /// Whether the partner has this person's identity details. They are needed before the first naira top-up.
    func kycStatus() async throws -> KycStatus
    func saveKyc(_ identity: TopUpIdentity) async throws
    /// For an account made before dollar wallets: the passkey options for its wallet, then the wallet itself.
    func walletOptions() async throws -> PasskeyOptions
    func createWallet(challengeId: String, credential: Data) async throws -> MoneyWallet
}

enum KycStatus: String, Codable, Sendable {
    case required, done
}

extension DollarAPI {
    func bankTopUp(naira: Int) async throws -> BankTopUp {
        try await bankTopUp(naira: naira, identity: nil)
    }

    func sendStatus(id: String) async throws -> DollarSendStatus {
        DollarSendStatus(sendId: id, state: "submitted", signature: nil)
    }

    func approveSend(id: String, deviceStamp: String) async throws -> DollarSendResult {
        throw TransferError.notSetUp
    }

    func startDeviceKey(publicKey: String) async throws -> DeviceKeyState {
        throw TransferError.notSetUp
    }

    func approveDeviceKey(id: String, stamp: String) async throws -> DeviceKeyState {
        throw TransferError.notSetUp
    }
}

/// The words the dollar screens use. No chain, token or address ever reaches the person.
enum DollarWords {
    static let cryptoWords = #"\b(near|usdc|usdt|vault|chain|network|address|gas|token|solana|base|wallet|crypto|intents)\b"#

    static func showsCrypto(_ text: String) -> Bool {
        text.range(of: cryptoWords, options: [.regularExpression, .caseInsensitive]) != nil
    }

    static func dollars(_ value: String) -> String {
        guard let amount = TokenAmount(decimalString: value.hasPrefix("-") ? String(value.dropFirst()) : value) else { return "$0.00" }
        let cents = (amount.baseUnits + 5_000) / 10_000
        let whole = Money.grouped(Int(cents / 100))
        return "$\(whole).\(String(format: "%02lld", cents % 100))"
    }

    struct Line: Equatable {
        let title: String
        let amount: String
        let status: String
        let incoming: Bool
        let stopped: Bool
    }

    static func line(_ item: ActivityItem) -> Line {
        let incoming = item.kind == .deposit || item.kind == .transferIn
        let stopped = ["refused", "refunded", "failed", "expired"].contains(item.status)
        let sign = stopped ? "" : incoming ? "+" : "−"
        return Line(
            title: title(item, incoming: incoming),
            amount: item.usd.map { sign + dollars($0) } ?? "",
            status: status(item.status),
            incoming: incoming,
            stopped: stopped
        )
    }

    private static func title(_ item: ActivityItem, incoming: Bool) -> String {
        if item.kind == .deposit { return "Added money" }
        let who = showsCrypto(item.party.name) ? (incoming ? "someone" : "an account") : item.party.name
        if item.kind == .payout, let bank = item.party.institution { return "To \(who) at \(bank)" }
        return incoming ? "From \(who)" : "To \(who)"
    }

    private static func status(_ status: String) -> String {
        switch status {
        case "paid", "received", "sent": "Done"
        case "refunded": "Returned to you"
        case "refused": "Stopped"
        case "failed", "expired": "Didn't go through"
        default: "On its way"
        }
    }
}
