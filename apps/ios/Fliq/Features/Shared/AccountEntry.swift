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
        didSet { if number != oldValue { verified = nil; ruledOut = [] } }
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

    /// Asks the likeliest banks at once and keeps the first, by rank, that knows the account, so the person types a
    /// number and the bank and name appear. With no match the person picks the bank, as before.
    func detect(among candidates: [Institution]) async {
        let number = number
        guard isComplete, verified == nil, !isVerifying, !candidates.isEmpty else { return }
        isVerifying = true
        errorMessage = nil
        asking = candidates
        defer { isVerifying = false; asking = [] }
        let api = api
        let found = await withTaskGroup(of: (Int, VerifiedAccount?).self) { group in
            for (rank, bank) in candidates.enumerated() {
                group.addTask { (rank, try? await api.verify(Account(bank: bank.code, number: number))) }
            }
            var results: [(Int, VerifiedAccount)] = []
            for await (rank, account) in group { if let account { results.append((rank, account)) } }
            return results.min { $0.0 < $1.0 }
        }
        guard number == self.number, verified == nil else { return }
        guard let (rank, account) = found else {
            ruledOut.formUnion(candidates)
            return
        }
        let bank = candidates[rank]
        institution = bank
        var confirmed = account
        confirmed.country = country
        confirmed.logoKey = bank.logoKey
        verified = confirmed
    }

    func verify() async {
        guard isComplete, verified == nil, !isVerifying else { return }
        isVerifying = true
        errorMessage = nil
        defer { isVerifying = false }
        do {
            var confirmed = try await api.verify(Account(bank: institution.code, number: number))
            confirmed.country = country
            confirmed.logoKey = institution.logoKey
            verified = confirmed
        } catch APIError.server(_, let detail) {
            errorMessage = detail.message
        } catch {
            errorMessage = "We couldn't confirm this account with \(institution.name)."
        }
    }
}
