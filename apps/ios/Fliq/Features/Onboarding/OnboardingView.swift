import SwiftUI

enum OnboardingStep: Hashable {
    case claimName, invite, profile, ownAccount
}

/// Welcome, a passkey when talking to the real API, claim a name, add a face, add your own account, then Home.
struct OnboardingView: View {
    private let profile: ProfileStore
    private let accounts: AccountBook
    private let isLive: Bool
    private let api: any FliqAPI
    @State private var passkeys = PasskeyAuthenticator()
    @State private var passkeyWorking = false
    @State private var passkeyMessage: String?
    private let memory = PasskeyMemory()
    @State private var flow: OnboardingFlow
    @State private var path: [OnboardingStep] = []
    private let openedInvite: @MainActor () -> InviteLink?

    init(environment: AppEnvironment) {
        profile = environment.profile
        accounts = environment.accounts
        isLive = environment.isLive
        api = environment.api
        openedInvite = { [environment] in environment.pendingInvite }
        _flow = State(initialValue: OnboardingFlow(
            api: environment.api, names: environment.names, isLive: environment.isLive, photos: environment.photos, recovery: environment.recovery,
            referrals: environment.referralAPI, invite: environment.pendingInvite
        ))
    }

    var body: some View {
        NavigationStack(path: $path) {
            WelcomeView(
                onStart: start,
                isWorking: passkeyWorking,
                message: passkeyMessage
            )
            .navigationDestination(for: OnboardingStep.self, destination: screen)
        }
        .tint(Theme.textPrimary)
    }

    @ViewBuilder
    private func screen(_ step: OnboardingStep) -> some View {
        switch step {
        case .claimName:
            ClaimNameView(flow: flow, onContinue: claim)
        case .invite:
            InviteCodeView(model: flow.invite, opened: openedInvite(), onContinue: { path.append(.profile) })
        case .profile:
            ProfileSetupView(flow: flow, onContinue: { path.append(.ownAccount) })
        case .ownAccount:
            YourAccountView(entry: flow.ownAccount, onDone: finish)
        }
    }

    private func start() {
        if isLive { return continueWithPasskey() }
        path.append(.claimName)
    }

    /// One button for everyone. It signs in with the passkey this app recorded, or with any fliq passkey already on
    /// this iPhone, and creates the account when there is none or the server no longer knows the one offered.
    private func continueWithPasskey() {
        guard !passkeyWorking else { return }
        passkeyWorking = true
        passkeyMessage = nil
        Task {
            defer { passkeyWorking = false }
            do {
                let known = memory.ids
                let options = try await api.passkeyOptions(.login)
                let response: Data
                do {
                    response = try await passkeys.signIn(options, allowed: known, onlyIfOnThisDevice: known.isEmpty)
                } catch PasskeyError.cancelled where known.isEmpty {
                    return try await createWithPasskey()
                } catch PasskeyError.failed {
                    // The narrow request was refused by the system: the recorded passkey is gone from this iPhone, or
                    // the quiet lookup is not allowed here. Ask plainly, offering every fliq passkey the iPhone has.
                    do {
                        response = try await passkeys.signIn(options)
                    } catch PasskeyError.failed(let reason) {
                        return couldNotSignIn(reason)
                    }
                }
                do {
                    let user = try await api.finishPasskey(.login, challengeId: options.challengeId, credential: response)
                    memory.remember(passkeys.lastCredentialID)
                    flow.passkeyKey = passkeys.lastPasskeyKey
                    signedIn(user)
                } catch let error as APIError where Self.isRejectedPasskey(error) {
                    memory.forget()
                    try await createWithPasskey()
                }
            } catch {
                couldNotCreate(error)
            }
        }
    }

    /// The API answers a passkey it has no account for with 401 "Unknown passkey".
    static func isRejectedPasskey(_ error: APIError) -> Bool {
        switch error {
        case .server(let status, _), .unexpected(let status): (400..<500).contains(status)
        case .refused: false
        }
    }

    private func createWithPasskey() async throws {
        let options = try await api.passkeyOptions(.register)
        let response = try await passkeys.register(options)
        let user = try await api.finishPasskey(.register, challengeId: options.challengeId, credential: response)
        memory.remember(passkeys.lastCredentialID)
        flow.passkeyKey = passkeys.lastPasskeyKey
        signedIn(user)
    }

    private func couldNotCreate(_ error: any Error) {
        if case PasskeyError.cancelled = error { return }
        if error is APIError || error is URLError { return passkeyMessage = "We couldn't reach fliq. Check your connection and try again." }
        if PasskeyAuthenticator.isNotReady(error) { return passkeyMessage = Self.notReadyMessage }
        passkeyMessage = "We couldn't create your passkey. Try again."
    }

    // iOS checks with Apple that fliq may use fliq.cash passkeys. After 30 seconds of trying it is stuck, not slow, and a
    // restart is what clears it (seen on a real iPhone on 15 Nov 2026: the check failed for minutes, network fine).
    static let notReadyMessage = "Your iPhone couldn't confirm fliq is allowed to use your passkey. Restart your iPhone and try again. Your account and money are safe."

    /// Says it was the sign-in that failed, with the system's own code so support can tell why.
    private func couldNotSignIn(_ reason: String) {
        passkeyMessage = Self.signInFailure(reason)
    }

    static func signInFailure(_ reason: String) -> String {
        let code = reason.split(separator: ":").first.flatMap { Int($0) }
        if code == PasskeyAuthenticator.notReadyCode { return notReadyMessage }
        return "We couldn't sign you in with your passkey. Try again." + (code.map { " (code \($0))" } ?? "")
    }

    /// A returning user already has a name and goes straight to Home.
    private func signedIn(_ user: User) {
        guard let account = user.nearAccount else { return path.append(.claimName) }
        // The passkey just made its NEAR key: the first send on this iPhone uses it instead of asking again.
        SessionPasskey.keep(passkeys.lastPasskeyKey, for: account)
        profile.completeOnboarding(account: account, displayName: user.displayName)
    }

    private func claim() {
        Task { if await flow.claim() { path.append(isLive ? .invite : .profile) } }
    }

    private func finish() {
        if let own = flow.ownAccount.verified { accounts.setOwn(own) }
        Task {
            await flow.saveProfile()
            let name = flow.claimed ?? (flow.canClaim ? flow.name?.account : nil)
            profile.completeOnboarding(account: name, displayName: flow.displayName)
        }
    }
}
