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
    let approval: DollarApproval
}

struct DollarSendResult: Codable, Sendable, Equatable {
    enum State: String, Codable, Sendable {
        case sending, done, failed
    }

    let sendId: String
    let state: State
}

/// A fliq person by handle, or a saved bank account by its recipient id.
enum DollarRecipient: Sendable, Equatable {
    case person(String)
    case bank(recipientId: String)
}

struct BankTopUp: Codable, Sendable, Equatable {
    let topupId: String
    let naira: String
    let usd: String
    let bankName: String
    let accountNumber: String
    let accountName: String
    let payBy: Date
}

protocol DollarAPI: Sendable {
    func balance() async throws -> DollarBalance
    func draftSend(to: DollarRecipient, usd: TokenAmount) async throws -> DollarSendDraft
    func approveSend(id: String, stamp: String) async throws -> DollarSendResult
    func bankTopUp(naira: Int) async throws -> BankTopUp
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
