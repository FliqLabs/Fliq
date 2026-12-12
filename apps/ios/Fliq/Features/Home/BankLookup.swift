import Foundation
import Observation

/// Finds which bank a pasted Nigerian account number belongs to, by asking the banks people use most, a few more every moment.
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
    static let stagger = 0.6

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
        async let list = institutions.isEmpty ? ((try? await api.institutions(in: .ng)) ?? []) : institutions
        let hit = await firstHit(number, at: candidates())
        institutions = await list
        if Task.isCancelled { return }
        guard let (code, found) = hit else { return state = .notFound }
        var account = found
        account.country = .ng
        account.logoKey = institutions.first { $0.code == code }?.logoKey
        state = .found([account])
    }

    /// Banks the user already paid come before the common ones.
    private func candidates() -> [String] {
        var order: [String] = []
        for code in saved.map(\.bank) + Self.likely where !order.contains(code) {
            order.append(code)
        }
        return order
    }

    /// A wrong bank can take seconds to say no, so nothing waits on it: each wave starts on a timer, and the first bank
    /// that knows the number wins and the rest are cancelled.
    private func firstHit(_ number: String, at codes: [String]) async -> (String, VerifiedAccount)? {
        let api = api
        return await withTaskGroup(of: (String, VerifiedAccount)?.self) { group in
            for (index, code) in codes.enumerated() {
                let delay = Self.stagger * Double(index / Self.wave)
                group.addTask {
                    if delay > 0 { try? await Task.sleep(for: .seconds(delay)) }
                    guard !Task.isCancelled, let account = try? await api.verify(Account(bank: code, number: number)) else { return nil }
                    return (code, account)
                }
            }
            for await result in group {
                if let result {
                    group.cancelAll()
                    return result
                }
            }
            return nil
        }
    }
}
