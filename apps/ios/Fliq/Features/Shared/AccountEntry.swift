import Foundation
import Observation

/// A bank account being typed in and confirmed by the bank. Used by Pay and by onboarding.
@MainActor
@Observable
final class AccountEntry {
    private(set) var country = Country.ng
    private(set) var institutions = Institution.supported
    var institution = Institution.supported[0] {
        didSet { if institution != oldValue { verified = nil } }
    }
    var number = "" {
        didSet { if number != oldValue { stopChecking(); verified = nil; ruledOut = [] } }
    }
    private(set) var verified: VerifiedAccount?
    private(set) var isVerifying = false
    private(set) var errorMessage: String?

    private let api: any FliqAPI

    init(api: any FliqAPI) {
        self.api = api
    }

    var maxLength: Int { country.numberLengths.upperBound }

    var isComplete: Bool {
        country.numberLengths.contains(number.count) && number.allSatisfy(\.isNumber)
    }

    /// A Nigerian number is checked as soon as its tenth digit lands. A Kenyan one can be shorter, so it waits for a pause.
    var checksOnLastDigit: Bool { number.count == maxLength }

    func choose(_ country: Country) async {
        guard country != self.country else { return }
        self.country = country
        number = ""
        institutions = []
        errorMessage = nil
        await loadInstitutions()
    }

    func loadInstitutions() async {
        let country = country
        guard let listed = try? await api.institutions(in: country), !listed.isEmpty, country == self.country else {
            if institutions.isEmpty { institutions = country == .ng ? Institution.supported : [] }
            return
        }
        institutions = listed
        if !listed.contains(institution), let first = listed.first { institution = first }
    }

    /// Starts from an account the bank already confirmed, such as a saved one.
    func use(_ account: VerifiedAccount) {
        country = account.country ?? .ng
        institution = institutions.first { $0.code == account.bank }
            ?? Institution(code: account.bank, name: account.institution, country: country, logoKey: account.logoKey)
        number = account.number
        verified = account
    }

    /// Banks this number was checked with and that didn't know it, so they aren't offered again.
    private(set) var ruledOut: Set<Institution> = []
    /// The banks being asked right now, while the bank finds itself.
    private(set) var asking: [Institution] = []

    /// Which check the screen is showing. A newer one takes over, and the older one's answer is dropped.
    private var check = 0

    private func startChecking(_ banks: [Institution]) -> Int {
        check += 1
        isVerifying = true
        errorMessage = nil
        asking = banks
        return check
    }

    /// Lets go of the check on screen, so a new number or a bank the person picks is never held up by a slow one.
    func stopChecking() {
        check += 1
        isVerifying = false
        asking = []
    }

    /// Asks the likeliest banks at once and shows the first that knows the account, without waiting for the others.
    /// With no match the person picks the bank.
    func detect(among candidates: [Institution]) async {
        let number = number
        guard isComplete, verified == nil, !isVerifying, !candidates.isEmpty else { return }
        let mine = startChecking(candidates)
        let api = api
        let result = await BankSearch.run(count: candidates.count) { rank in
            do {
                return .knows(try await api.verify(Account(bank: candidates[rank].code, number: number)))
            } catch APIError.server(let status, _) where status < 500 {
                return .unknown
            } catch {
                return .noAnswer
            }
        }
        guard mine == check else { return }
        stopChecking()
        guard !Task.isCancelled else { return }
        guard let (rank, account) = result.match else {
            ruledOut.formUnion(result.unknown.map { candidates[$0] })
            if result.unknown.count < candidates.count { errorMessage = "We couldn't find it on our own. Tap the bank." }
            return
        }
        let bank = candidates[rank]
        institution = bank
        var confirmed = account
        confirmed.country = country
        confirmed.logoKey = bank.logoKey
        verified = confirmed
    }

    /// Checks with the bank the person picked, taking over from a search that is still going.
    func verify() async {
        guard isComplete, verified == nil else { return }
        let bank = institution
        if isVerifying, asking == [bank] { return }
        let mine = startChecking([bank])
        do {
            var confirmed = try await api.verify(Account(bank: bank.code, number: number))
            guard mine == check else { return }
            confirmed.country = country
            confirmed.logoKey = bank.logoKey
            verified = confirmed
        } catch APIError.server(_, let detail) {
            guard mine == check else { return }
            errorMessage = detail.message
        } catch {
            guard mine == check else { return }
            errorMessage = "We couldn't confirm this account with \(bank.name)."
        }
        stopChecking()
    }
}

/// Asks several banks about one number and stops as soon as it can.
enum BankSearch {
    enum Answer: Sendable {
        case knows(VerifiedAccount), unknown, noAnswer
    }

    struct Result: Sendable {
        var match: (Int, VerifiedAccount)?
        var unknown: [Int] = []
    }

    private enum Event: Sendable {
        case answer(Int, Answer), timeUp
    }

    /// `grace` is how long a likelier bank gets to answer after another one has: a phone number can be an account at
    /// both OPay and PalmPay. `patience` is the longest the whole search can take.
    static func run(
        count: Int,
        grace: Duration = .milliseconds(500),
        patience: Duration = .seconds(8),
        ask: @escaping @Sendable (Int) async -> Answer
    ) async -> Result {
        await withTaskGroup(of: Event.self) { group in
            for rank in 0..<count { group.addTask { .answer(rank, await ask(rank)) } }
            group.addTask { try? await Task.sleep(for: patience); return .timeUp }
            var result = Result()
            var waiting = Set(0..<count)
            for await event in group {
                guard case .answer(let rank, let answer) = event else { break }
                waiting.remove(rank)
                switch answer {
                case .knows(let account):
                    if result.match == nil { group.addTask { try? await Task.sleep(for: grace); return .timeUp } }
                    if rank < result.match?.0 ?? count { result.match = (rank, account) }
                case .unknown: result.unknown.append(rank)
                case .noAnswer: break
                }
                if waiting.isEmpty { break }
                if let best = result.match?.0, !waiting.contains(where: { $0 < best }) { break }
            }
            group.cancelAll()
            return result
        }
    }
}
