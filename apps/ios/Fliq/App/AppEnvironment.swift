import Foundation
import Observation
import UIKit

/// The composition root. The app builds one from Info.plist; tests and previews pass
/// their own parts, so no screen ever constructs a client itself.
@MainActor
@Observable
final class AppEnvironment {
    let api: any FliqAPI
    /// True when `api` is the real server: balances come from it and onboarding signs in first.
    let isLive: Bool
    let names: any NameDirectory
    let router: AppRouter
    let profile: ProfileStore
    let activity: ActivityStore
    let vault: VaultStore
    /// On the dollar wallet: what is still in the old NEAR vault, such as a payment from an older app. Home offers to
    /// move it over.
    let oldVault = VaultStore()
    /// The amount that just landed, shown as a banner over any screen for a few seconds.
    private(set) var arrival: TokenAmount?
    /// A payment request link the app was opened with, waiting for Home to open it. Kept through sign-in.
    var pendingPayLink: PayLink?
    /// True while a tab's list is being scrolled, so the tab bar can shrink out of the way and grow back after.
    var isScrolling = false
    /// An invite link the app was opened with. Onboarding fills the code in; a signed-in user sees it on Invite friends.
    var pendingInvite: InviteLink?
    @ObservationIgnored private var hasReadBalance = false
    @ObservationIgnored private var riseCheck: Task<Void, Never>?
    @ObservationIgnored private var expectsUntil = ContinuousClock.now
    let deposits: any DepositAPI
    let recovery: any AccountRecovering
    let limits: any LimitsAPI
    let sends: any SendsAPI
    let agents: AgentStore
    let accounts: AccountBook
    let wallets: WalletBook
    /// Sends from the NEAR vault, signed with this iPhone's key.
    let vaultTransfers: any VaultTransfers
    /// The dollar wallet's API. The server has it only when dollar wallets are on, and only for accounts that have one.
    let dollarAPI: (any DollarAPI)?
    /// Dollars lent to Solana lending protocols. Exists with the dollar wallet; the server says whether it is open.
    let earnAPI: (any EarnAPI)?
    /// Invite friends: codes, links and rewards.
    let referralAPI: any ReferralAPI
    /// The last invite figures read, for the Home card. Nil until read.
    private(set) var referrals: ReferralOverview?
    /// fliq Wrapped: the user's year, for the Home card and the story.
    let wrappedAPI: any WrappedAPI
    /// Read once a session. Nil until read; its `available` says whether there is a year to show.
    private(set) var wrapped: Wrapped?
    /// The last Earn figures read, for the Home card. Nil until read, or when Earn is not there.
    private(set) var earn: EarnOverview?
    /// Covered sends, points and fliq Plus. Nil until read; only on the dollar wallet.
    private(set) var plan: PlanOverview?
    /// Where this account's money lives. Read from the server after sign-in and kept, so launch starts on the right one.
    private(set) var rail: MoneyRail
    @ObservationIgnored private var railChecked = false
    /// True once the server has said which rail this account is on this session.
    private(set) var railKnown = false
    /// Whether the partner has this person's identity details. Nil until read, and on the NEAR vault.
    private(set) var kyc: KycStatus?
    @ObservationIgnored private let dollarStamp: @Sendable (DollarApproval) async throws -> String
    let withdrawals: any Withdrawals
    /// Nil when no Cloudinary preset is configured: the photo then stays on this iPhone.
    let photos: (any PhotoUploads)?
    let paj: any PajAPI
    let pajSignIn: any PajSignIn
    /// A testnet build's stand-in destination for Paj deposits; nil on mainnet, where they land in the vault.
    let pajTestRecipient: String?
    let inbox: WalletInbox
    /// Made with everything else, so Home has something to draw on the app's first frame.
    let home: HomeModel
    /// The send on its way: its animation, then the pill at the top of Home.
    let flight = MoneyInFlight()
    let preferences: Preferences
    let biometrics: any Biometrics
    let lock: AppLock
    /// Set only when `FliqDollarApp` is YES: the dollar app replaces Home, Transfer and Activity.
    let dollar: DollarModel?

    init(
        api: any FliqAPI,
        isLive: Bool = false,
        names: (any NameDirectory)? = nil,
        router: AppRouter = AppRouter(),
        profile: ProfileStore = ProfileStore(),
        activity: ActivityStore = ActivityStore(),
        vault: VaultStore = VaultStore(),
        deposits: any DepositAPI = FixtureDepositAPI(),
        recovery: any AccountRecovering = FixtureAccountRecovery(),
        limits: any LimitsAPI = FixtureLimitsAPI(),
        sends: any SendsAPI = FixtureSendsAPI(),
        agentAPI: any AgentAPI = FixtureAgentAPI(),
        accounts: AccountBook = AccountBook(),
        wallets: WalletBook = WalletBook(),
        transfers: any VaultTransfers = FixtureVaultTransfers(),
        withdrawals: any Withdrawals = FixtureWithdrawals(),
        photos: (any PhotoUploads)? = FixturePhotoUploads(),
        paj: (any PajAPI)? = nil,
        pajSignIn: (any PajSignIn)? = nil,
        pajTestRecipient: String? = "demo-wallet",
        walletTopUp: any WalletTopUp = FixtureWalletTopUp(),
        preferences: Preferences = Preferences(),
        biometrics: any Biometrics = DeviceBiometrics(),
        lock: AppLock = AppLock(),
        dollarAPI: (any DollarAPI)? = nil,
        earnAPI: (any EarnAPI)? = nil,
        referralAPI: any ReferralAPI = FixtureReferralAPI(),
        wrappedAPI: any WrappedAPI = FixtureWrappedAPI(),
        dollarApp: Bool = false,
        rail: MoneyRail = .stored(),
        dollarStamp: @escaping @Sendable (DollarApproval) async throws -> String = { try await PasskeyAuthenticator.stampNow($0) }
    ) {
        self.api = api
        self.isLive = isLive
        self.names = names ?? (isLive ? APINameDirectory(api: api) : FixtureNameDirectory())
        self.router = router
        self.profile = profile
        self.activity = activity
        self.vault = vault
        self.deposits = deposits
        self.recovery = recovery
        self.limits = limits
        self.sends = sends
        self.accounts = accounts
        // Live builds keep saved accounts on the server too, so deleting the app loses none of them.
        if isLive { accounts.connect(api) }
        // Fixture builds list the sample wallets from spec/fixtures, so the demo has some to show.
        self.wallets = wallets
        wallets.connect(api)
        vaultTransfers = transfers
        self.dollarAPI = dollarAPI
        self.earnAPI = earnAPI
        self.referralAPI = referralAPI
        self.wrappedAPI = wrappedAPI
        self.rail = dollarAPI == nil ? .vault : rail
        // Fixture builds never ask the server, so a UI test says the account is still on the vault.
        railKnown = ProcessInfo.processInfo.arguments.contains("--vault-account")
        self.dollarStamp = dollarStamp
        self.withdrawals = withdrawals
        self.photos = photos
        let demoPaj = FixturePaj()
        self.paj = paj ?? demoPaj
        self.pajSignIn = pajSignIn ?? demoPaj
        self.pajTestRecipient = pajTestRecipient
        inbox = WalletInbox(topUp: walletTopUp)
        home = HomeModel(api: api, vault: vault, inbox: inbox)
        self.preferences = preferences
        if isLive { preferences.connect(api) }
        agents = AgentStore(api: agentAPI, vault: { profile.name ?? NearNetwork.current.vault })
        self.biometrics = biometrics
        self.lock = lock
        dollar = dollarApp ? dollarAPI.map { DollarModel(api: $0, fliq: api) } : nil
        inbox.onAdded = { [weak self] in await self?.refreshVault() }
    }

    static func live(bundle: Bundle = .main) -> AppEnvironment {
        #if DEBUG
        if let testing = uiTesting(bundle: bundle) { return testing }
        #endif
        let info = bundle.infoDictionary ?? [:]
        guard let api = liveAPI(info: info) else {
            return AppEnvironment(
                api: FixtureClient(bundle: bundle), dollarAPI: FixtureDollarAPI(), earnAPI: FixtureEarnAPI(), dollarApp: dollarApp(info), rail: .vault
            )
        }
        let profile = ProfileStore()
        let rpc = (info["FliqNearRPCURL"] as? String).flatMap(URL.init(string:)) ?? URL(string: "https://rpc.testnet.near.org")!
        let keys = KeychainDeviceKeys()
        let transfers = RelayedVaultTransfers(
            api: api,
            rpc: NEARRPC(url: rpc),
            keys: keys,
            sender: { await profile.name },
            vault: { try? await api.me().vault }
        )
        let agents = HTTPAgentAPI(
            client: api,
            relay: DelegateRelay(api: api, rpc: NEARRPC(url: rpc), keys: keys),
            owner: { await profile.name }
        )
        let walletTopUp = RelayedWalletTopUp(
            rpc: NEARRPC(url: rpc),
            relay: DelegateRelay(api: api, rpc: NEARRPC(url: rpc), keys: keys),
            owner: { await profile.name },
            vault: { try? await api.me().vault }
        )
        let withdrawals = RelayedWithdrawals(
            api: api,
            rpc: NEARRPC(url: rpc),
            keys: keys,
            owner: { await profile.name },
            vault: { try? await api.me().vault }
        )
        let environment = AppEnvironment(
            api: api, isLive: true, profile: profile,
            // The last balance and history are shown at launch, then refreshed: nobody opens fliq to a $0 that isn't true.
            activity: ActivityStore(cache: .standard), vault: VaultStore(cache: .standard),
            deposits: HTTPDepositAPI(client: api),
            recovery: AccountRecovery(
                api: api, rpc: NEARRPC(url: rpc), device: keys, recovery: KeychainRecoveryKeys(), biometrics: DeviceBiometrics(),
                account: { await profile.name }
            ), limits: HTTPLimitsAPI(client: api), sends: HTTPSendsAPI(client: api), agentAPI: agents,
            transfers: transfers, withdrawals: withdrawals, photos: cloudinary(info: info),
            paj: HTTPPaj(), pajSignIn: pajSignIn(info: info, api: api),
            pajTestRecipient: (info["FliqPajTestRecipient"] as? String).flatMap { $0.isEmpty ? nil : $0 },
            walletTopUp: walletTopUp,
            dollarAPI: HTTPDollarAPI(client: api),
            earnAPI: HTTPEarnAPI(client: api),
            referralAPI: HTTPReferralAPI(client: api),
            wrappedAPI: HTTPWrappedAPI(client: api),
            dollarApp: dollarApp(info)
        )
        Task {
            await api.sessions.whenEnded {
                Task { @MainActor in environment.signedOutByServer() }
            }
        }
        return environment
    }

    static let preview = AppEnvironment(
        api: FixtureClient(),
        profile: ProfileStore(defaults: UserDefaults(suiteName: "preview") ?? .standard),
        biometrics: AlwaysApprove(),
        lock: .off()
    )

    private static func pajSignIn(info: [String: Any], api: HTTPClient) -> WebPajSignIn {
        let web = (info["FliqWebBaseURL"] as? String).flatMap(URL.init(string:)) ?? URL(string: "https://fliq.cash")!
        let device = UIDevice.current.identifierForVendor?.uuidString ?? UUID().uuidString
        return WebPajSignIn(base: web, bearer: { await api.freshAccessToken() }, deviceID: device)
    }

    private static func cloudinary(info: [String: Any]) -> CloudinaryUploads? {
        guard
            let cloud = info["FliqCloudinaryCloud"] as? String, !cloud.isEmpty,
            let preset = info["FliqCloudinaryPreset"] as? String, !preset.isEmpty
        else { return nil }
        return CloudinaryUploads(cloud: cloud, preset: preset)
    }

    private static func dollarApp(_ info: [String: Any]) -> Bool {
        (info["FliqDollarApp"] as? String)?.uppercased() == "YES"
    }

    private static func liveAPI(info: [String: Any]) -> HTTPClient? {
        guard
            info["FliqDataSource"] as? String == "api",
            let base = (info["FliqAPIBaseURL"] as? String).flatMap(URL.init(string:))
        else { return nil }
        return HTTPClient(baseURL: base, apiKey: info["FliqAPIKey"] as? String ?? "")
    }

    /// The API refused the session for good: back to sign-in. The next one in may be someone else, so nothing of this
    /// account stays: not its balance, history, saved banks and wallets, name, Earn or money on its way.
    func signedOutByServer() {
        forgetAccount()
    }

    /// Sign out from Settings. Also drops this iPhone's send key, which belongs to this account's wallet.
    func signOut() async {
        forgetAccount()
        DeviceSendKey.forget()
        await PushNotifications.shared.signOut()
        await api.signOut()
    }

    private func forgetAccount() {
        router.reset()
        riseCheck?.cancel()
        hasReadBalance = false
        flight.forget()
        profile.signOut()
        vault.forget()
        oldVault.forget()
        activity.forget()
        dollar?.forget()
        home.forget()
        accounts.clear()
        wallets.clear()
        earn = nil
        plan = nil
        wrapped = nil
        kyc = nil
        Self.verifiedNames.delete(Self.verifiedNameKey)
        rail = .vault
        railChecked = false
        railKnown = false
        MoneyRail.forget()
        UserDefaults.standard.removeObject(forKey: HomeModel.photoKey)
    }

    /// Forgot the app passcode: sign out and clear the lock. Signing back in with the passkey loses nothing.
    func forgotPasscode() async {
        lock.reset()
        await signOut()
    }

    /// Reads the balance from the API. On fixtures the vault mirrors this device's own top-ups and payouts.
    func refreshVault() async {
        guard isLive else { return }
        if !railChecked { await checkRail() }
        if rail == .dollar, let old = try? await api.vaultBalance() { oldVault.sync(old) }
        guard let balance = try? await liveBalance() else { return }
        take(balance)
    }

    private func liveBalance() async throws -> VaultBalance? {
        switch rail {
        case .vault: return try await api.vaultBalance()
        case .dollar:
            guard let balance = try await dollarAPI?.balance(), let usd = TokenAmount(decimalString: balance.usd) else { return nil }
            return VaultBalance(account: profile.name ?? "", available: usd, reserved: .zero, total: usd, inSync: true)
        }
    }

    private func take(_ balance: VaultBalance?) {
        guard let balance else { return }
        // The balance kept from last time is what this one is compared with, so money that came while fliq was closed shows.
        if !hasReadBalance, vault.isKnown { flight.read(balance: vault.balance) }
        hasReadBalance = true
        vault.sync(balance)
        noticed(balance.available)
    }

    /// Reads the balance without setting off another check. False when it couldn't be read.
    private func readBalance() async -> Bool {
        guard let balance = try? await liveBalance() else { return false }
        vault.sync(balance)
        flight.read(balance: balance.available)
        return true
    }

    /// Earn's figures for the Home card. Only on the dollar wallet; a failed read keeps what was shown.
    func refreshReferrals() async {
        if let fresh = try? await referralAPI.overview() { referrals = fresh }
    }

    /// The year is read once: it only changes with a new money move, and the story should not shift under a reader.
    func refreshWrapped() async {
        guard wrapped == nil else { return }
        if let fresh = try? await wrappedAPI.wrapped() { wrapped = fresh }
    }

    func refreshEarn() async {
        guard rail == .dollar, let earnAPI else { return }
        if let fresh = try? await earnAPI.overview() { earn = fresh }
    }

    func refreshPlan() async {
        guard rail == .dollar, let dollarAPI else { return }
        if let fresh = try? await dollarAPI.plan() { plan = fresh }
    }

    /// Sends go from whichever place this account's money lives.
    var transfers: any VaultTransfers {
        guard rail == .dollar, let dollarAPI else { return vaultTransfers }
        return DollarTransfers(api: dollarAPI, stamp: dollarStamp)
    }

    /// An account with a dollar wallet uses it for everything; any other keeps the NEAR vault. A failed check keeps
    /// what was known, so a dropped connection never moves anyone.
    func checkRail() async {
        guard let dollarAPI else { return }
        let before = rail
        defer {
            if rail != before {
                // The balance kept from last time was another account's kind of money: nothing to compare with.
                hasReadBalance = true
                flight.startBalanceOver()
            }
        }
        do {
            _ = try await dollarAPI.wallet()
            rail = .dollar
        } catch APIError.unexpected(status: 404), APIError.server(status: 404, _) {
            rail = .vault
        } catch {
            return
        }
        railChecked = true
        railKnown = true
        rail.store()
    }

    func refreshKyc() async {
        guard rail == .dollar, let dollarAPI, let status = try? await dollarAPI.kycStatus() else { return }
        kyc = status
    }

    func kycSaved(name: String) {
        kyc = .done
        try? Self.verifiedNames.save(name, for: Self.verifiedNameKey)
    }

    /// The name the person verified with, kept on this iPhone so the pay screen can say whose account to pay from.
    /// Nil when they verified on another device.
    var verifiedName: String? { Self.verifiedNames.load(String.self, for: Self.verifiedNameKey) }

    private static let verifiedNames = Keychain(service: "cash.fliq.verified-name")
    private static let verifiedNameKey = "name"

    /// Once the account has its dollar wallet, its money is read from there.
    /// An account still on the NEAR vault has to set up its dollar account before it can use fliq. That covers
    /// old accounts that never migrated and new ones, which sign up before the wallet exists.
    var needsDollarWallet: Bool {
        dollarAPI != nil && railKnown && rail == .vault
    }

    func movedToDollarWallet() async {
        await checkRail()
        await refreshVault()
        await refreshKyc()
    }

    /// Loads the account's history. Fixture builds keep Activity to what this device did, as the UI tests expect,
    /// unless `--sample-activity` asks for the fixture history.
    func refreshActivity() async {
        guard isLive || ProcessInfo.processInfo.arguments.contains("--sample-activity") else { return }
        await activity.load(from: api)
    }

    /// Hands the pill at the top of Home what Activity knows now.
    func syncFlight() {
        let lines = activity.lines
        if activity.hasLoaded { flight.remember(lines) }
        flight.sync(lines)
    }

    /// A balance the server just gave. When it went up, the history is read for the reason, and a second read makes sure
    /// before money nobody listed is called received.
    private func noticed(_ balance: TokenAmount) {
        guard flight.read(balance: balance) else { return syncFlight() }
        riseCheck?.cancel()
        riseCheck = Task { [weak self] in
            await self?.refreshActivity()
            self?.syncFlight()
            try? await Task.sleep(for: .seconds(3))
            guard !Task.isCancelled, let self, await readBalance() else { return }
            await refreshActivity()
            guard !Task.isCancelled else { return }
            syncFlight()
            flight.receiveUnlisted(activity.lines)
        }
    }

    /// Nothing pushes a new balance to an open app, so while fliq is on screen it is read quietly. Right after somebody
    /// was shown how to pay in, it is read more often and Activity along with it.
    func watchBalance() async {
        guard isLive else { return }
        var checks = 0
        while !Task.isCancelled {
            let isExpecting = ContinuousClock.now < expectsUntil
            try? await Task.sleep(for: isExpecting ? .seconds(4) : .seconds(10))
            guard !Task.isCancelled else { return }
            checks += 1
            if isExpecting, checks.isMultiple(of: 3) { await refreshActivity() }
            if let balance = try? await liveBalance() { take(balance) }
        }
    }

    /// Somebody is about to pay in: a deposit can land minutes after the person left the screen they started on.
    func watchForArrival(for window: Duration = .seconds(900)) {
        expectsUntil = ContinuousClock.now + window
    }

    func announceArrival(_ amount: TokenAmount) {
        arrival = amount
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(5))
            if self?.arrival == amount { self?.arrival = nil }
        }
    }

    #if DEBUG
    /// `--ui-testing` runs on fixtures with a fresh profile and no Face ID prompt.
    /// Add `--onboarded` to start on Home, and `--funded` for $100 in the vault so a cash-out can be quoted.
    private static func uiTesting(bundle: Bundle) -> AppEnvironment? {
        let arguments = ProcessInfo.processInfo.arguments
        guard arguments.contains("--ui-testing"), let defaults = UserDefaults(suiteName: "ui-testing") else { return nil }
        defaults.removePersistentDomain(forName: "ui-testing")
        let profile = ProfileStore(defaults: defaults)
        if arguments.contains("--onboarded") { profile.completeOnboarding(account: arguments.contains("--named") ? "dara" + FliqName.suffix : nil, displayName: nil) }
        let accounts = AccountBook(keychain: nil)
        if arguments.contains("--sample-recipients") { seedRecipients(accounts) }
        // `--wallet-cards` shows the Home cards for moving to a dollar wallet; with `--dollar-wallet`, the one for KYC.
        let onDollarWallet = arguments.contains("--dollar-wallet")
        // `--vault-account` is an account the server still has on the vault: the dollar account gate opens first.
        let walletCards = onDollarWallet || arguments.contains("--wallet-cards") || arguments.contains("--vault-account")
        let environment = AppEnvironment(
            api: FixtureClient(bundle: bundle), profile: profile, activity: ActivityStore(defaults: defaults), vault: VaultStore(balance: TokenAmount(baseUnits: arguments.contains("--funded") ? 100_000_000 : 0)),
            recovery: FixtureAccountRecovery(
                arguments.contains("--new-iphone") ? .canRestore : .notBackedUp, otherDevices: arguments.contains("--lost-iphone") ? 1 : 0
            ),
            accounts: accounts,
            wallets: WalletBook(keychain: nil),
            walletTopUp: FixtureWalletTopUp(refund: arguments.contains("--refund") ? Refund.sample : nil),
            preferences: Preferences(defaults: defaults), biometrics: AlwaysApprove(), lock: uiTestingLock(arguments, defaults: defaults),
            // `--no-dollars` starts the dollar wallet at $0, what a new account sees.
            dollarAPI: walletCards
                ? FixtureDollarAPI(hasWallet: onDollarWallet, usd: TokenAmount(baseUnits: arguments.contains("--no-dollars") ? 0 : 100_000_000)) : nil,
            earnAPI: onDollarWallet ? FixtureEarnAPI(kamino: arguments.contains("--earning") ? 250_041_200 : 0) : nil,
            // `--wrapped` shows the sample year. Off otherwise, so the first Home card is the one the tests expect.
            wrappedAPI: arguments.contains("--wrapped") ? FixtureWrappedAPI(bundle: bundle) : NoWrappedAPI(),
            rail: onDollarWallet ? .dollar : .vault,
            // UI tests have no passkey: the sample API accepts any stamp.
            dollarStamp: { _ in "ui-testing" }
        )
        if let step = ["--receiving", "--receiving-direct"].first(where: arguments.contains) {
            Task { await environment.rehearseArrival(isListed: step == "--receiving") }
        }
        return environment
    }

    /// `--receiving` plays $25 coming from a bank: on its way, then in the balance. `--receiving-direct` plays dollars
    /// that reach the balance with no row in Activity.
    private func rehearseArrival(isListed: Bool) async {
        func row(_ status: String) -> [ActivityItem] {
            [.bankDeposit(.init(depositId: "top_demo", naira: 34_408, usd: "25.00", startedAt: .now), status: status, at: .now, activityId: "act_top_demo")]
        }
        func balance(_ dollars: Int64) -> VaultBalance {
            let usd = TokenAmount(baseUnits: dollars * 1_000_000)
            return VaultBalance(account: "", available: usd, reserved: .zero, total: usd, inSync: true)
        }
        take(balance(100))
        try? await Task.sleep(for: .seconds(4))
        if isListed {
            activity.setHistoryForTesting(row("pending"))
            try? await Task.sleep(for: .seconds(6))
            activity.setHistoryForTesting(row("received"))
            try? await Task.sleep(for: .seconds(3))
            take(balance(125))
        } else {
            vault.sync(balance(125))
            flight.read(balance: vault.balance)
            flight.receiveUnlisted(activity.lines)
        }
    }

    /// The lock stays out of UI tests unless `--lock-setup` asks for the Secure fliq screen
    /// or `--locked` starts on the lock screen with the passcode 123456.
    private static func uiTestingLock(_ arguments: [String], defaults: UserDefaults) -> AppLock {
        guard arguments.contains("--lock-setup") || arguments.contains("--locked") else { return .off() }
        let lock = AppLock(defaults: defaults, keychain: nil)
        if arguments.contains("--locked") { lock.setPasscode("123456") }
        return lock
    }

    /// The people on the App Design v5 Pay to screen, for screenshots of a full list.
    private static func seedRecipients(_ accounts: AccountBook) {
        accounts.setOwn(VerifiedAccount(bank: "058", number: "0123456789", accountName: "DARA OKONKWO", institution: "GTBank", country: .ng, logoKey: "gtbank"))
        accounts.save(VerifiedAccount(bank: "999992", number: "8012343301", accountName: "EMEKA STUDIOS LTD", institution: "OPay", country: .ng, logoKey: "opay"))
        accounts.save(VerifiedAccount(bank: "mpesa", number: "0712345412", accountName: "WANJIRU K.", institution: "M-Pesa", country: .ke, logoKey: "mpesa"))
    }
    #endif
}
