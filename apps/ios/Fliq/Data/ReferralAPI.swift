import Foundation

protocol ReferralAPI: Sendable {
    func overview() async throws -> ReferralOverview
    /// Says who invited this user. Once, in the first week.
    func setInviter(code: String) async throws -> ReferralJoined
    /// Who a code belongs to. Needs no session.
    func lookup(code: String) async throws -> ReferralJoined
}

struct HTTPReferralAPI: ReferralAPI {
    let client: HTTPClient

    func overview() async throws -> ReferralOverview {
        try await client.send("GET", "referrals")
    }

    func setInviter(code: String) async throws -> ReferralJoined {
        try await client.send("PUT", "referrals/inviter", body: ["code": code])
    }

    func lookup(code: String) async throws -> ReferralJoined {
        try await client.send("GET", "referrals/\(code)")
    }
}

/// The sample build: the fixture overview, and any code but "nobody" belongs to Tobi.
actor FixtureReferralAPI: ReferralAPI {
    private var inviter: ReferralPerson?
    private let bundle: Bundle

    init(bundle: Bundle = .main) {
        self.bundle = bundle
    }

    func overview() async throws -> ReferralOverview {
        let fixture: ReferralOverview = try FixtureClient(bundle: bundle).load("referrals.overview")
        guard let inviter else { return fixture }
        return ReferralOverview(
            enabled: fixture.enabled, code: fixture.code, link: fixture.link, inviterUsd: fixture.inviterUsd,
            friendUsd: fixture.friendUsd, inviterPoints: fixture.inviterPoints, friendPoints: fixture.friendPoints,
            qualifyUsd: fixture.qualifyUsd, windowDays: fixture.windowDays, invited: fixture.invited,
            qualified: fixture.qualified, earnedUsd: fixture.earnedUsd, thisMonthUsd: fixture.thisMonthUsd,
            points: fixture.points, thisMonthPoints: fixture.thisMonthPoints, totalPoints: fixture.totalPoints,
            friends: fixture.friends, inviter: inviter, canSetInviter: false
        )
    }

    func setInviter(code: String) async throws -> ReferralJoined {
        let joined = try await lookup(code: code)
        inviter = joined.inviter
        return joined
    }

    func lookup(code: String) async throws -> ReferralJoined {
        guard code.lowercased() != "nobody" else { throw APIError.unexpected(status: 404) }
        return try FixtureClient(bundle: bundle).load("referral.joined")
    }
}
