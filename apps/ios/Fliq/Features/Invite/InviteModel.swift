import Foundation
import Observation
import UIKit

/// The Invite screen: the user's link, what it has earned, and the friends who joined with it.
@MainActor
@Observable
final class InviteModel {
    let api: any ReferralAPI
    let profile: ProfileStore
    let photoURL: URL?
    private(set) var overview: ReferralOverview?
    private(set) var failed = false
    private(set) var copied = false

    init(api: any ReferralAPI, profile: ProfileStore, photoURL: URL? = nil, overview: ReferralOverview? = nil) {
        self.api = api
        self.profile = profile
        self.photoURL = photoURL
        self.overview = overview
    }

    func load() async {
        do {
            overview = try await api.overview()
            failed = false
        } catch {
            failed = overview == nil
        }
    }

    /// What goes in the share sheet: the link with a line that says what the friend gets.
    var shareMessage: String {
        guard let overview else { return "Join me on fliq." }
        let friend = PlanOverview.points(overview.friendPoints)
        let line = "Join me on fliq, one dollar account for everything. Use my link and you start with \(friend)."
        // A message is read later, so it carries the date the offer ends and not a countdown.
        guard let offer = overview.offer else { return line }
        return line + " \(offer.title), ends \(offer.endsAt.formatted(.dateTime.day().month(.wide)))."
    }

    /// The link as people read it, without the scheme.
    var shownLink: String? {
        overview?.link?.replacingOccurrences(of: "https://", with: "")
    }

    func copyLink() {
        guard let link = overview?.link else { return }
        Pasteboard.copy(link)
        copied = true
        Task {
            try? await Task.sleep(for: .seconds(1.6))
            copied = false
        }
    }
}

/// Entering a friend's code: a name or a whole link, looked up as it is typed, then saved to the account.
@MainActor
@Observable
final class InviteCodeModel {
    enum Status: Equatable {
        case empty, invalid, checking, found(ReferralPerson), unknown, unreachable, saved(ReferralPerson)
    }

    static let checkDelay: Duration = .milliseconds(350)

    var text = "" {
        didSet { if text != oldValue { scheduleCheck() } }
    }
    private(set) var status = Status.empty
    private(set) var isSaving = false
    var problem: String?
    private let api: any ReferralAPI
    private var check: Task<Void, Never>?
    private var askedForTap = false

    init(api: any ReferralAPI, prefilled: InviteLink? = nil) {
        self.api = api
        if let prefilled {
            text = prefilled.code
            scheduleCheck()
        }
    }

    /// For a friend who came from an invite link, so they never type the name: the link the app was opened with, or
    /// else the tap on the invite page from this phone before fliq was installed. Never over what the user typed.
    func fillIn(opened: InviteLink?) async {
        guard text.isEmpty else { return }
        if let opened { return text = opened.code }
        guard !askedForTap else { return }
        askedForTap = true
        guard let code = try? await api.matchTap(), let link = InviteLink(code: code), text.isEmpty else { return }
        text = link.code
    }

    var link: InviteLink? { InviteLink(typed: text) }
    var canSave: Bool {
        if case .found = status { return !isSaving }
        return false
    }
    var inviter: ReferralPerson? {
        switch status {
        case .found(let person), .saved(let person): person
        default: nil
        }
    }

    private func scheduleCheck() {
        check?.cancel()
        problem = nil
        guard !text.trimmingCharacters(in: .whitespaces).isEmpty else { return status = .empty }
        guard let link else { return status = .invalid }
        status = .checking
        check = Task { [weak self] in
            try? await Task.sleep(for: Self.checkDelay)
            guard !Task.isCancelled else { return }
            await self?.resolve(link)
        }
    }

    /// Runs the lookup now. The view debounces through `text`; tests call this.
    func resolve(_ link: InviteLink) async {
        do {
            let joined = try await api.lookup(code: link.code)
            guard !Task.isCancelled, self.link == link else { return }
            status = .found(joined.inviter)
        } catch APIError.server(status: 404, _), APIError.unexpected(status: 404) {
            guard !Task.isCancelled, self.link == link else { return }
            status = .unknown
        } catch {
            guard !Task.isCancelled, self.link == link else { return }
            status = .unreachable
        }
    }

    /// Saves the inviter. False when the server said no, with the reason in `problem`.
    func save() async -> Bool {
        guard canSave, let link else { return false }
        isSaving = true
        defer { isSaving = false }
        do {
            let joined = try await api.setInviter(code: link.code)
            status = .saved(joined.inviter)
            return true
        } catch APIError.server(_, let detail) {
            problem = detail.message
        } catch APIError.refused(let refusal) {
            problem = refusal.error.message
        } catch {
            problem = "We couldn't save that just now. You can add it later from Invite friends."
        }
        return false
    }
}

enum Pasteboard {
    static func copy(_ text: String) {
        UIPasteboard.general.string = text
    }
}
