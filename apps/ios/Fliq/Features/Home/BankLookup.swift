import Foundation
import Observation

/// Finds which bank a pasted Nigerian account number belongs to, by asking the banks people use most, a few at a time.
@MainActor
@Observable
final class BankLookup {
    enum State: Equatable {
        case idle, searching
        case found([VerifiedAccount])
        case notFound
    }

    /// OPay, Moniepoint, PalmPay and Kuda first: their numbers are phone numbers, the most common thing pasted.
    static let likely = [
        "999992", "090405", "100033", "090267", "058", "044", "000015", "000016",
        "000004", "000017", "000003", "000007", "000001", "000012", "000018", "000008",
    ]
    static let wave = 4

    private(set) var state = State.idle
    private let api: any FliqAPI
    private let saved: [VerifiedAccount]
    private var institutions: [Institution] = []

    init(api: any FliqAPI, saved: [VerifiedAccount]) {
        self.api = api
        self.saved = saved
    }

    func reset() {
        state = .idle
    }

    func find(_ number: String) async {
        if let known = saved.first(where: { $0.number == number }) {
            state = .found([known])
            return
        }
        state = .searching
        if institutions.isEmpty { institutions = (try? await api.institutions(in: .ng)) ?? [] }
        let order = candidates()
        var start = 0
        while start < order.count {
            let codes = Array(order[start..<min(start + Self.wave, order.count)])
            let hits = await verify(number, at: codes)
            if Task.isCancelled { return }
            if !hits.isEmpty {
                state = .found(hits)
                return
            }
            start += Self.wave
        }
        state = .notFound
    }

    /// Banks the user already paid come before the common ones.
    private func candidates() -> [String] {
        var order: [String] = []
        for code in saved.map(\.bank) + Self.likely where !order.contains(code) {
            order.append(code)
        }
        return order
    }

    private func verify(_ number: String, at codes: [String]) async -> [VerifiedAccount] {
        let api = api
        let found = await withTaskGroup(of: (Int, VerifiedAccount)?.self) { group in
            for (index, code) in codes.enumerated() {
                group.addTask {
                    guard let account = try? await api.verify(Account(bank: code, number: number)) else { return nil }
                    return (index, account)
                }
            }
            var results: [(Int, VerifiedAccount)] = []
            for await result in group {
                if let result { results.append(result) }
            }
            return results
        }
        return found.sorted { $0.0 < $1.0 }.map { index, account in
            var account = account
            account.country = .ng
            account.logoKey = institutions.first { $0.code == codes[index] }?.logoKey
            return account
        }
    }
}
