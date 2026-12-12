import Foundation

/// Every payment between the user and one fliq person, oldest first, so Pay can show them as a conversation.
struct PaymentThread: Equatable {
    struct Message: Identifiable, Equatable {
        let id: String
        let amount: TokenAmount
        let outgoing: Bool
        let at: Date
        let status: String
    }

    let messages: [Message]

    init(history: [ActivityItem], with account: String) {
        messages = history
            .filter { ($0.kind == .transferIn || $0.kind == .transferOut) && $0.party.nearAccount == account }
            .compactMap { item in
                guard let amount = item.usd.flatMap({ TokenAmount(decimalString: $0.hasPrefix("-") ? String($0.dropFirst()) : $0) }) else { return nil }
                return Message(id: item.id, amount: amount, outgoing: item.kind == .transferOut, at: item.at, status: item.status)
            }
            .sorted { $0.at < $1.at }
    }

    /// Up to three amounts the user sent this person before, most recent first, as one-tap suggestions.
    var usualAmounts: [TokenAmount] {
        var seen: [TokenAmount] = []
        for message in messages.reversed() where message.outgoing && !seen.contains(message.amount) {
            seen.append(message.amount)
            if seen.count == 3 { break }
        }
        return seen
    }
}
