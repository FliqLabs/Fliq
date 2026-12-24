import Foundation

/// `GET /plan`: covered sends left, points, and what fliq Plus offers. fliq pays the network fee on a few sends a
/// month; after those each send carries `feeUsd`. Plus is one payment for a month of covered sends and double points.
struct PlanOverview: Codable, Sendable, Equatable {
    enum Kind: String, Codable, Sendable { case free, plus }

    struct Points: Codable, Sendable, Equatable {
        let balance: Int
        let thisMonth: Int
        let multiplier: Int
    }

    struct Plus: Codable, Sendable, Equatable {
        let priceUsd: String
        let coveredSends: Int
        let days: Int
        let pointsMultiplier: Int
    }

    struct Free: Codable, Sendable, Equatable {
        let coveredSends: Int
        let days: Int
    }

    struct Award: Codable, Sendable, Equatable, Identifiable {
        let points: Int
        let kind: String
        let note: String?
        let at: Date

        var id: String { kind + at.description }
    }

    let enabled: Bool
    let plan: Kind
    let coveredSends: Int
    let coveredSendsLeft: Int
    let resetsAt: Date?
    let endsAt: Date?
    let pending: Bool
    let feeUsd: String
    let points: Points
    let plus: Plus
    let free: Free
    let history: [Award]

    var isPlus: Bool { plan == .plus }
    /// On Plus, or the payment for it is landing: the app treats both as a member.
    var isOn: Bool { isPlus || pending }

    /// "$9.99" for the button and the small print.
    var price: String { DollarWords.dollars(plus.priceUsd) }

    /// "3 of 5 free sends left", or on Plus "47 of 50 covered sends left".
    var sendsLine: String {
        "\(coveredSendsLeft) of \(coveredSends) \(isPlus ? "covered" : "free") sends left"
    }

    /// The Settings row: what the plan is doing for this person right now.
    var settingsLabel: String {
        if pending { return "Starting" }
        if isPlus, let endsAt { return "On until \(endsAt.formatted(.dateTime.day().month()))" }
        return "\(coveredSendsLeft) free sends left"
    }

    /// "150 points" or "1 point".
    static func points(_ count: Int) -> String {
        count == 1 ? "1 point" : "\(count.formatted()) points"
    }
}

/// `POST /plan/plus`: the payment that buys Plus, approved like any send, and the plan it buys.
struct PlusPurchase: Decodable, Sendable, Equatable {
    let draft: DollarSendDraft
    let planId: String

    private enum CodingKeys: String, CodingKey { case planId }

    init(draft: DollarSendDraft, planId: String) {
        self.draft = draft
        self.planId = planId
    }

    init(from decoder: Decoder) throws {
        draft = try DollarSendDraft(from: decoder)
        planId = try decoder.container(keyedBy: CodingKeys.self).decode(String.self, forKey: .planId)
    }
}
