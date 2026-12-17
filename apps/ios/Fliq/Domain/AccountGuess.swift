import Foundation

/// Which bank or mobile money network an account number most likely belongs to, best guess first, so the person
/// types the number and the bank finds itself (as OPay and Moniepoint do). A guess is only ever a guess: nothing is
/// paid until the bank itself confirms the name on the account.
enum AccountGuess {
    /// How many of the best guesses are checked with the banks at once.
    static let tries = 3

    static func rank(_ number: String, in institutions: [Institution], country: Country, method: SendMethod) -> [Institution] {
        let digits = number.filter(\.isNumber)
        let pool = institutions.filter { method == .mobileMoney ? $0.type == .mobileMoney : $0.type == .bank }
        var ranked: [Institution] = []
        func add(_ list: [Institution]) {
            for institution in list where !ranked.contains(institution) { ranked.append(institution) }
        }
        switch (country, method) {
        case (.ng, _):
            if looksLikeNigerianPhone(digits) { add(named(["opay", "palmpay", "moniepoint", "kuda"], in: pool)) }
            add(pool.filter { passesNUBAN(digits, bank: $0) })
            add(named(looksLikeNigerianPhone(digits) ? [] : ["gtbank", "access", "zenith", "first bank", "uba"], in: pool))
            add(named(["opay", "moniepoint", "palmpay", "kuda", "gtbank", "access", "zenith", "first bank", "uba"], in: pool))
        case (_, .mobileMoney):
            add(named(networks(for: digits, in: country), in: pool))
        default:
            break
        }
        add(pool)
        return ranked
    }

    /// True when a guess is worth checking straight away rather than waiting for the person to pick.
    static func isConfident(_ number: String, country: Country, method: SendMethod) -> Bool {
        let digits = number.filter(\.isNumber)
        if country == .ng { return true }
        return method == .mobileMoney && !networks(for: digits, in: country).isEmpty
    }

    // MARK: Nigeria

    /// OPay, PalmPay and Moniepoint hand out the owner's phone number, without its 0, as the account number.
    static func looksLikeNigerianPhone(_ digits: String) -> Bool {
        guard digits.count == 10, let first = digits.first, let second = digits.dropFirst().first else { return false }
        return "789".contains(first) && "01".contains(second)
    }

    /// The CBN NUBAN check digit: the institution code and the first nine digits, weighted 3, 7, 3 in turn, must
    /// give the tenth digit. Commercial banks use their three-digit CBN code (as "000" plus it), others their
    /// six-digit code.
    static func passesNUBAN(_ digits: String, bank: Institution) -> Bool {
        guard digits.count == 10, let code = nubanCode(bank) else { return false }
        let all = (code + digits.prefix(9)).compactMap { $0.wholeNumberValue }
        guard all.count == 15, let last = digits.last?.wholeNumberValue else { return false }
        let weights = [3, 7, 3, 3, 7, 3, 3, 7, 3, 3, 7, 3, 3, 7, 3]
        let sum = zip(all, weights).reduce(0) { $0 + $1.0 * $1.1 }
        return (10 - sum % 10) % 10 == last
    }

    /// fliq's institution codes are NIP codes; NUBAN wants the CBN bank code for commercial banks.
    private static func nubanCode(_ bank: Institution) -> String? {
        if let cbn = cbnCodes[bank.code] { return "000" + cbn }
        guard bank.code.count == 6, !bank.code.hasPrefix("000") else { return nil }
        return bank.code
    }

    private static let cbnCodes: [String: String] = [
        "058": "058", "000013": "058", "044": "044", "000014": "044", "000015": "057", "000016": "011",
        "000004": "033", "000003": "214", "000007": "070", "000001": "232", "000017": "035", "000018": "032",
        "000012": "221", "000010": "050", "000008": "076", "000002": "082", "000023": "101", "000020": "030",
        "000011": "215", "000006": "301", "000021": "068", "000009": "023", "000027": "103", "000025": "102",
        "000022": "100", "000026": "302", "000031": "105", "000036": "107",
    ]

    // MARK: Mobile money

    /// The network a phone number is on, from the digits after the leading 0 (or the country code).
    static func networks(for digits: String, in country: Country) -> [String] {
        let local = localPart(digits, country: country)
        let two = String(local.prefix(2)), three = String(local.prefix(3))
        switch country {
        case .ke:
            let airtel = ["73", "75", "78", "10"].contains(two) && !["757", "758", "759"].contains(three) || three == "762"
            if airtel { return ["airtel"] }
            if ["70", "71", "72", "74", "79", "11"].contains(two) || ["757", "758", "759", "768", "769"].contains(three) {
                return ["safaricom", "m-pesa", "mpesa"]
            }
        case .ug:
            if ["77", "78", "76", "39"].contains(two) { return ["mtn", "momo"] }
            if ["70", "75", "74"].contains(two) { return ["airtel"] }
        case .tz:
            if ["74", "75", "76"].contains(two) { return ["vodacom", "m-pesa", "mpesa"] }
            if ["71", "65", "67"].contains(two) { return ["tigo", "mixx"] }
            if ["68", "69", "78"].contains(two) { return ["airtel"] }
            if two == "62" { return ["halotel"] }
        case .rw:
            if ["78", "79"].contains(two) { return ["mtn", "momo"] }
            if ["72", "73"].contains(two) { return ["airtel"] }
        case .zm:
            if ["96", "76"].contains(two) { return ["mtn", "momo"] }
            if ["97", "77"].contains(two) { return ["airtel"] }
            if ["95"].contains(two) { return ["zamtel"] }
        case .gh:
            if ["24", "54", "55", "59", "25", "53"].contains(two) { return ["mtn", "momo"] }
            if ["20", "50"].contains(two) { return ["telecel", "vodafone"] }
            if ["26", "56", "27", "57"].contains(two) { return ["airteltigo", "airtel"] }
        case .ng:
            break
        }
        return []
    }

    private static func localPart(_ digits: String, country: Country) -> Substring {
        let dialing: [Country: String] = [.ke: "254", .ug: "256", .tz: "255", .rw: "250", .zm: "260", .gh: "233", .ng: "234"]
        if let code = dialing[country], digits.hasPrefix(code) { return digits.dropFirst(code.count) }
        return digits.hasPrefix("0") ? digits.dropFirst() : Substring(digits)
    }

    private static func named(_ keys: [String], in pool: [Institution]) -> [Institution] {
        keys.flatMap { key in pool.filter { $0.name.lowercased().contains(key) || $0.code.lowercased().contains(key) } }
    }
}
