import Foundation

/// What a person typed or pasted into Send: a Nigerian account number, a fliq name or a wallet address.
enum SendTarget: Equatable {
    case empty
    /// Digits so far, short of a full account number.
    case partNumber(Int)
    case bankNumber(String)
    /// A fliq user's NEAR account.
    case person(String)
    case wallet(String)
    case unknown

    static func read(_ raw: String) -> SendTarget {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty { return .empty }
        let digits = text.filter { $0 != " " && $0 != "-" }
        if digits.allSatisfy({ $0.isASCII && $0.isNumber }) {
            if digits.count == 10 { return .bankNumber(digits) }
            return digits.count < 10 ? .partNumber(digits.count) : .unknown
        }
        if let account = FliqName.account(typed: text) { return .person(account) }
        let address = WithdrawAddress.normalized(text)
        if isEVM(address) || WithdrawAddress.problem(address, own: nil, contracts: []) == nil { return .wallet(address) }
        return .unknown
    }

    private static func isEVM(_ address: String) -> Bool {
        address.range(of: "^0x[0-9a-f]{40}$", options: .regularExpression) != nil
    }
}
