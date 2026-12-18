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

    static let maxNaira = 5_000_000
    /// About $1.40: below this the provider's fees eat most of it. The API refuses less too.
    static let minNaira = 2_000
    static let pollInterval: Duration = .seconds(5)

    private(set) var stage: Stage = .amount
    var text = ""
    var identity = TopUpIdentity.blank
    private(set) var topUp: BankTopUp?
    private(set) var problem: String?
    private(set) var isWorking = false

    static let quickAmounts = [10_000, 50_000, 200_000, 1_000_000]

    private let api: any DollarAPI
    /// Naira for one dollar at the live rate, for the estimate shown while typing. The order sets the exact amount.
    let rate: Double?
    /// The identity details are not saved yet, so they are asked for before the bank details.
    private(set) var needsIdentity: Bool

    init(api: any DollarAPI, rate: Double? = nil, needsIdentity: Bool = false) {
        self.api = api
        self.rate = rate
        self.needsIdentity = needsIdentity
    }

    var naira: Int? { Int(text).flatMap { (Self.minNaira...Self.maxNaira).contains($0) ? $0 : nil } }

    var isOverLimit: Bool { (Int(text) ?? 0) > Self.maxNaira }

    var isUnderMinimum: Bool { (Int(text) ?? 0) > 0 && (Int(text) ?? 0) < Self.minNaira }

    /// Roughly what lands, at the live rate. Nil until there is an amount and a rate.
    var dollarsEstimate: Decimal? {
        guard let typed = Int(text), typed > 0, let rate, rate > 0 else { return nil }
        return Decimal(typed) / Decimal(rate)
    }

    func pick(_ amount: Int) {
        text = String(amount)
        problem = nil
    }

    func identitySaved() {
        needsIdentity = false
    }

    func type(_ typed: String) -> String {
        let digits = String(typed.filter(\.isNumber).drop { $0 == "0" })
        if digits.count <= 8 { text = digits }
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
            needsIdentity = true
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
