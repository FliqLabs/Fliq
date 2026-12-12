import Foundation

/// This calendar month from the activity the server lists, counting only what finished: dollars in, dollars out, and
/// naira cashed out.
struct MonthSummary: Equatable {
    var moneyIn: Decimal = 0
    var moneyOut: Decimal = 0
    var cashedOutNaira = 0
    var cashOuts = 0

    private static let finished: Set<String> = ["paid", "received", "sent"]

    init(history: [ActivityItem], now: Date = .now, calendar: Calendar = .current) {
        for item in history where Self.finished.contains(item.status) && calendar.isDate(item.at, equalTo: now, toGranularity: .month) {
            let usd = item.usd.flatMap { Decimal(string: $0) } ?? 0
            switch item.kind {
            case .deposit, .transferIn:
                moneyIn += usd
            case .transferOut:
                moneyOut += usd
            case .payout:
                moneyOut += usd
                cashOuts += 1
                if item.local?.currency.uppercased() == "NGN", let naira = item.local.flatMap({ Int($0.amount) }) { cashedOutNaira += naira }
            default:
                break
            }
        }
    }
}
