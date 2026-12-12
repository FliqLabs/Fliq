import Foundation
import Observation

/// Add money from a Nigerian bank into the dollar wallet: a naira amount, a one-time identity check when the partner
/// asks for it, the account to pay, then the top-up followed until the dollars land or it closes.
@MainActor
@Observable
final class NairaTopUpModel {
    enum Stage: Equatable {
        case amount, identity, paying, finished
    }

    static let maxNaira = 50_000
    static let pollInterval: Duration = .seconds(5)

    private(set) var stage: Stage = .amount
    var text = ""
    var identity = TopUpIdentity(fullName: "", birthDate: Calendar.current.date(byAdding: .year, value: -25, to: .now) ?? .now, document: .bvn, number: "")
    private(set) var topUp: BankTopUp?
    private(set) var problem: String?
    private(set) var isWorking = false

    private let api: any DollarAPI

    init(api: any DollarAPI) {
        self.api = api
    }

    var naira: Int? { Int(text).flatMap { (1...Self.maxNaira).contains($0) ? $0 : nil } }

    var amountNote: String? {
        guard let typed = Int(text), typed > Self.maxNaira else { return nil }
        return "The most you can add at once is ₦50,000."
    }

    func type(_ typed: String) -> String {
        let digits = String(typed.filter(\.isNumber).drop { $0 == "0" })
        if digits.count <= 6 { text = digits }
        problem = nil
        return text
    }

    func start() async {
        guard naira != nil, !isWorking else { return }
        await create(with: nil)
    }

    func confirmIdentity() async {
        guard stage == .identity, identity.isComplete, !isWorking else { return }
        await create(with: identity)
    }

    func backToAmount() {
        stage = .amount
        problem = nil
    }

    private func create(with identity: TopUpIdentity?) async {
        guard let naira else { return }
        isWorking = true
        defer { isWorking = false }
        do {
            topUp = try await api.bankTopUp(naira: naira, identity: identity)
            problem = nil
            stage = .paying
        } catch APIError.server(_, let detail) where detail.code == "kyc_required" {
            problem = nil
            stage = .identity
        } catch APIError.server(_, let detail) {
            problem = detail.message
        } catch APIError.refused(let refusal) {
            problem = refusal.error.message
        } catch {
            problem = "We couldn't get bank details just now. Try again."
        }
    }

    /// Asks where the top-up is until it lands, is sent back, or the account expires.
    func watch() async {
        while stage == .paying, let current = topUp, !Task.isCancelled {
            try? await Task.sleep(for: Self.pollInterval)
            guard let next = try? await api.topUp(id: current.topupId) else { continue }
            topUp = next
            if let state = next.state, !state.isOpen { stage = .finished }
        }
    }

    func check() async {
        guard stage == .paying, let current = topUp, let next = try? await api.topUp(id: current.topupId) else { return }
        topUp = next
        if let state = next.state, !state.isOpen { stage = .finished }
    }
}
