import Foundation

/// Someone the person has paid or been paid by, ready to pay again.
struct DollarPerson: Identifiable, Hashable, Sendable {
    let id: String
    let name: String
    let detail: String
    let recipient: DollarRecipient

    var initial: String { String(name.trimmingCharacters(in: CharacterSet(charactersIn: "@")).prefix(1)).uppercased() }

    static func handle(_ typed: String) -> DollarPerson? {
        let handle = typed.trimmingCharacters(in: .whitespaces).trimmingCharacters(in: CharacterSet(charactersIn: "@")).lowercased()
        guard !handle.isEmpty else { return nil }
        return DollarPerson(id: "person:\(handle)", name: "@\(handle)", detail: "On fliq", recipient: .person(handle))
    }
}

/// A preset amount on a person's page. `again` is the last amount sent to them.
struct QuickAmount: Hashable, Sendable {
    let amount: TokenAmount
    let again: Bool

    var label: String {
        let dollars = DollarWords.dollars(amount.decimalString)
        let short = dollars.hasSuffix(".00") ? String(dollars.dropLast(3)) : dollars
        return again ? "\(short) again" : short
    }
}

/// Threads built from the activity list until the API serves them per person.
enum DollarPeople {
    private static let accountSuffix = ".fliqaccount.near"
    private static let presets: [Int64] = [5, 10, 20, 50]

    static func person(for item: ActivityItem, banks: [VerifiedAccount]) -> DollarPerson? {
        switch item.kind {
        case .transferIn, .transferOut:
            guard let handle = handle(of: item) else { return nil }
            let named = !item.party.name.isEmpty && !DollarWords.showsCrypto(item.party.name) && !item.party.name.hasSuffix(accountSuffix)
            return DollarPerson(id: "person:\(handle)", name: named ? item.party.name : "@\(handle)", detail: "@\(handle)", recipient: .person(handle))
        case .payout:
            guard let last4 = item.party.accountLast4,
                  let bank = banks.first(where: { matches($0, last4: last4, institution: item.party.institution) }),
                  let recipientId = bank.recipientId
            else { return nil }
            return DollarPerson(id: "bank:\(recipientId)", name: bank.accountName, detail: "\(bank.bank) •••• \(last4)", recipient: .bank(recipientId: recipientId))
        default:
            return nil
        }
    }

    /// Everyone paid or paid by, most recent first, each once.
    static func recent(_ items: [ActivityItem], banks: [VerifiedAccount]) -> [DollarPerson] {
        var seen = Set<String>()
        return items.sorted { $0.at > $1.at }.compactMap { item in
            guard let person = person(for: item, banks: banks), seen.insert(person.id).inserted else { return nil }
            return person
        }
    }

    /// The payments with one person, oldest first, like a conversation.
    static func thread(with person: DollarPerson, in items: [ActivityItem], banks: [VerifiedAccount]) -> [ActivityItem] {
        items.filter { self.person(for: $0, banks: banks)?.id == person.id }.sorted { $0.at < $1.at }
    }

    /// The last amount that actually went to this person.
    static func lastSent(in thread: [ActivityItem]) -> TokenAmount? {
        thread.reversed().first { item in
            let line = DollarWords.line(item)
            return !line.incoming && !line.stopped && item.usd != nil
        }.flatMap { $0.usd.flatMap(TokenAmount.init(decimalString:)) }
    }

    static func quickAmounts(again: TokenAmount?) -> [QuickAmount] {
        let base = presets.map { QuickAmount(amount: TokenAmount(baseUnits: $0 * 1_000_000), again: false) }
        guard let again, again > .zero else { return base }
        return [QuickAmount(amount: again, again: true)] + base.filter { $0.amount != again }
    }

    /// What a payment bubble says under its amount.
    static func bubbleStatus(_ item: ActivityItem) -> String {
        let line = DollarWords.line(item)
        guard line.status == "Done" else { return line.status }
        return line.incoming ? "Received" : "Delivered"
    }

    private static func handle(of item: ActivityItem) -> String? {
        let account = item.party.nearAccount ?? item.party.name
        guard account.hasSuffix(accountSuffix) else { return nil }
        let handle = String(account.dropLast(accountSuffix.count))
        return handle.isEmpty ? nil : handle
    }

    private static func matches(_ bank: VerifiedAccount, last4: String, institution: String?) -> Bool {
        guard bank.recipientId != nil, bank.number.hasSuffix(last4) else { return false }
        guard let institution else { return true }
        return bank.institution == institution || bank.bank == institution
    }
}
