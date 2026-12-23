import SwiftUI

enum RootTab: Hashable {
    case home, earn, invite, activity
}

/// Where the money sheet opens: Receive from Activity on "How do you want to get paid?", Recipients on Pay to or on
/// adding a new bank recipient.
enum HomeSheet: Identifiable {
    case receive, qr, send, addRecipient, fromWallet, fliqName, dollarWallet, plus

    var id: Self { self }
}

struct RootView: View {
    @Environment(AppEnvironment.self) private var environment
    @Environment(\.scenePhase) private var scenePhase
    @State private var flow: PayFlow?
    @State private var personFlow: PersonPayFlow?
    @State private var withdrawFlow: WithdrawFlow?
    @State private var bankDeposit: BankDepositFlow?
    @State private var nairaTopUp: NairaTopUpModel?
    @State private var walletSend: WalletSendModel?
    @State private var walletSendSoon = false
    @State private var tab = RootTab.home
    @State private var sheet: HomeSheet?
    @State private var activityPath: [AppRoute] = []
    /// Set when this iPhone is signed in but its key is not on the account yet.
    /// Why a payment request link could not be paid: already paid, cancelled, your own, or not found.
    @State private var payLinkProblem: String?
    @State private var showsRecipients = false
    @State private var choice: MoneyChoice?
    @State private var scan: ScanToPayModel?
    @State private var afterScan: (() -> Void)?

    var body: some View {
        if let dollar = environment.dollar {
            DollarRootView(model: dollar)
        } else {
            tabs
        }
    }

    @ViewBuilder private var tabs: some View {
        @Bindable var router = environment.router

        ZStack {
            pane(.home) {
                NavigationStack(path: $router.path) {
                    SwipeToRecipients(isOpen: $showsRecipients) {
                        HomeView(model: environment.home, onMenu: { router.push(.settings) }, onQR: { sheet = environment.rail == .dollar ? .dollarWallet : .qr }, onRefresh: {
                            await environment.refreshVault()
                            await environment.refreshActivity()
                        }, activity: environment.activity, onSeeAll: { tab = .activity }, onOpenPayout: { router.push(.receipt(payoutId: $0)) }, onAddMoney: { open(.add) }, onSend: { router.push(.send) }, onGetPaid: { sheet = .fliqName }, onSendToBank: { open(.paste) }, onEarn: { tab = .earn }, onInvite: { tab = .invite }, onPlus: { sheet = .plus }, onOpenFlight: openFlight)
                    } recipients: { isShown in
                        RecipientsView(
                            isShown: isShown,
                            onBack: { withAnimation(SwipeReveal.settle) { showsRecipients = false } },
                            onAdd: { sheet = .addRecipient },
                            onSend: { router.push(.send) },
                            onPay: pay
                        )
                    }
                    .tabBarRoom(showsTabBar)
                    .navigationDestination(for: AppRoute.self) { pushed($0) }
                }
            }
            pane(.earn) { NavigationStack { earn.tabBarRoom(showsTabBar) } }
            if environment.referrals?.enabled == true {
                pane(.invite) {
                    NavigationStack {
                        InviteView(model: inviteModel())
                            .tabBarRoom(showsTabBar)
                            .navigationDestination(for: AppRoute.self) { pushed($0) }
                    }
                }
            }
            pane(.activity) {
                NavigationStack(path: $activityPath) {
                    ActivityView(store: environment.activity, onReceive: { if environment.rail == .dollar { open(.add) } else { sheet = .receive } }, onRefresh: { await environment.refreshActivity() }, onOpenReceipt: { activityPath.append(.receipt(payoutId: $0)) })
                        .padding(.horizontal, 16)
                        .background(Theme.ground.ignoresSafeArea())
                        .tabBarRoom(showsTabBar)
                        .navigationDestination(for: AppRoute.self) { pushed($0) }
                }
            }
        }
        .overlay(alignment: .bottom) {
            if showsTabBar {
                FliqTabBar(selection: $tab, items: tabItems, compact: environment.isScrolling)
                .padding(.bottom, 6)
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(.snappy(duration: 0.3), value: showsTabBar)
        .tint(Theme.textPrimary)
        .overlay(alignment: .top) {
            if let arrival = environment.arrival {
                ArrivalBanner(amount: arrival)
                    .transition(.move(edge: .top).combined(with: .opacity))
            }
        }
        .animation(.spring(response: 0.45, dampingFraction: 0.8), value: environment.arrival)
        .sensoryFeedback(.success, trigger: environment.arrival) { _, now in now != nil }
        // Nothing to set up before a send: a passkey sign-in just now adds this iPhone quietly, and Send does it otherwise.
        .task { await SigningAccess(recovery: environment.recovery, passkey: .signedIn).addThisIPhoneAfterSignIn() }
        .blur(radius: choice == nil ? 0 : 12)
        .overlay { choiceCard }
        .overlay {
            if environment.flight.isCovering, let trip = environment.flight.trip {
                SendFlightView(flight: environment.flight, trip: trip)
                    .id(trip.id)
                    .transition(.opacity)
            }
        }
        .animation(.easeOut(duration: 0.25), value: environment.flight.isCovering)
        // Home means Home, even when the send started from Recipients.
        .onChange(of: environment.flight.isAccepted) { _, accepted in
            if accepted { showsRecipients = false }
        }
        // On Home the pill says it; anywhere else this does.
        .onChange(of: environment.flight.arrival) { _, arrival in
            if let arrival, tab != .home || !router.path.isEmpty { environment.announceArrival(arrival.amount) }
        }
        .task(id: scenePhase) { if scenePhase == .active { await environment.watchBalance() } }
        // Money taken out of Earn is the person's own.
        .onChange(of: tab) { old, new in
            if old == .earn || new == .earn { environment.flight.expectOwnMoney() }
        }
        .onChange(of: environment.flight.outcome) { _, outcome in
            guard outcome != .moving else { return }
            Task {
                await environment.refreshVault()
                await environment.refreshActivity()
            }
        }
        .alert("Sending to a wallet is coming soon", isPresented: $walletSendSoon) {
            Button("OK", role: .cancel) {}
        } message: {
            Text("For now, send to a fliq user or a bank account.")
        }
        .fullScreenCover(item: $scan, onDismiss: { afterScan?(); afterScan = nil }) { scanner($0) }
        .sheet(item: $sheet) { sheet in
            content(of: sheet)
                .presentationDragIndicator(.visible)
                .presentationCornerRadius(32)
                .presentationBackground(Theme.sheet)
        }
        .task(id: environment.pendingPayLink) { await openPayLink() }
        .alert("Payment request", isPresented: Binding(get: { payLinkProblem != nil }, set: { if !$0 { payLinkProblem = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(payLinkProblem ?? "")
        }
        .task(id: router.path.isEmpty) {
            guard router.path.isEmpty else { return }
            await environment.refreshVault()
            await environment.refreshActivity()
            await environment.accounts.sync()
            await environment.wallets.sync()
            await environment.preferences.sync()
            await environment.home.loadProfile()
            // USDC waiting outside the vault and its refunds exist only for accounts on the NEAR vault.
            guard environment.rail == .vault else { return }
            await environment.inbox.load()
            await environment.inbox.returnNewRefunds()
        }
    }

    /// Earn has its own tab. An account without a dollar wallet has nothing to lend, so it sees that Earn is not open.
    private var tabItems: [FliqTabBar<RootTab>.Item] {
        var items: [FliqTabBar<RootTab>.Item] = [
            .init(tab: .home, icon: "house.fill", label: "Home"),
            .init(tab: .earn, icon: "chart.line.uptrend.xyaxis", label: "Earn"),
        ]
        if environment.referrals?.enabled == true { items.append(.init(tab: .invite, icon: "person.fill", label: "Invite")) }
        items.append(.init(tab: .activity, icon: "clock.arrow.circlepath", label: "Activity"))
        return items
    }

    /// The bar belongs to the tab roots. A pushed screen (Send, Settings, a receipt) is its own place and has no bar.
    private var showsTabBar: Bool {
        switch tab {
        case .home: environment.router.path.isEmpty && !showsRecipients
        case .activity: activityPath.isEmpty
        case .earn, .invite: true
        }
    }

    /// Every tab stays alive, so its scroll position and navigation survive a switch; only the chosen one is shown.
    private func pane<Content: View>(_ which: RootTab, @ViewBuilder content: () -> Content) -> some View {
        content()
            .opacity(tab == which ? 1 : 0)
            .allowsHitTesting(tab == which)
            .accessibilityHidden(tab != which)
    }

    private func inviteModel() -> InviteModel {
        InviteModel(api: environment.referralAPI, profile: environment.profile, photoURL: environment.home.photoURL, overview: environment.referrals)
    }

    @ViewBuilder private var earn: some View {
        if environment.rail == .dollar, let earnAPI = environment.earnAPI, let dollarAPI = environment.dollarAPI,
           let transfers = environment.transfers as? DollarTransfers {
            EarnView(model: EarnModel(
                api: earnAPI, dollar: dollarAPI, transfers: transfers,
                overview: environment.earn, spendable: environment.vault.balance
            ), onAddMoney: { open(.add) }) {
                environment.flight.expectOwnMoney()
                Task {
                    await environment.refreshVault()
                    await environment.refreshActivity()
                    await environment.refreshEarn()
                }
            }
        } else {
            EarnNotOpen().fliqScreen("Earn")
        }
    }

    /// The camera closes first; whatever was scanned carries on once it's gone.
    private func scanner(_ model: ScanToPayModel) -> some View {
        ScanToPayView(
            model: model,
            onPay: { account in finishScan { startPayment(to: account) } },
            onPerson: { name in finishScan { startPersonPayment(to: name) } },
            onWallet: { address in finishScan { startWithdraw(to: address) } },
            onTypeInstead: { finishScan { sheet = .addRecipient } }
        )
    }

    private func finishScan(then next: @escaping () -> Void) {
        afterScan = next
        scan = nil
    }

    /// Pushed screens own the whole display, so the tab bar steps aside for them.
    private func pushed(_ route: AppRoute) -> some View {
        destination(route).toolbar(.hidden, for: .tabBar)
    }

    @ViewBuilder
    private func content(of sheet: HomeSheet) -> some View {
        if sheet == .dollarWallet, let dollarAPI = environment.dollarAPI {
            DollarReceiveView(model: DollarReceiveModel(api: dollarAPI, deposits: environment.deposits), name: environment.profile.name)
                .task { environment.watchForArrival() }
        } else if sheet == .plus {
            PlusView().presentationDetents([.large])
        } else if sheet == .qr {
            ReceiveTokensView(
                model: ReceiveTokensModel(flow: makeReceive()),
                inbox: environment.inbox,
                name: environment.profile.name
            ) { self.sheet = nil }
            .presentationDetents([.large])
        } else {
            moveMoney(sheet)
        }
    }

    private func moveMoney(_ sheet: HomeSheet) -> some View {
        MoveMoneySheet(
            startingAt: Self.start(of: sheet),
            name: environment.profile.name,
            receive: makeReceive(),
            inbox: environment.inbox,
            makeRequest: { RequestFlow(api: environment.api, vault: environment.vault) },
            onAccount: { account in leaveSheet { startPayment(to: account) } },
            onPerson: { account in leaveSheet { startPersonPayment(to: account) } },
            onNewAccount: { account, save in leaveSheet { startPayment(to: account, save: save) } },
            onWallet: { leaveSheet { startWithdraw() } },
            onScanWallet: { address in leaveSheet { startWithdraw(to: address) } },
            onBankDeposit: { leaveSheet { startBankDeposit() } }
        )
    }

    private static func start(of sheet: HomeSheet) -> [MoveMoneySheet.Step] {
        switch sheet {
        case .receive: [.receive]
        case .send: [.payTo]
        case .addRecipient: [.recipientCurrency]
        case .fromWallet: [.currencies]
        case .fliqName: [.fliqName]
        case .qr, .dollarWallet, .plus: []
        }
    }

    @ViewBuilder private var choiceCard: some View {
        if let choice {
            ZStack(alignment: .bottom) {
                Theme.shade(0.3)
                    .ignoresSafeArea()
                    .onTapGesture { closeChoice() }
                    .transition(.opacity)
                MoneyChoiceCard(
                    choice: choice,
                    hasName: environment.profile.name != nil,
                    api: environment.api,
                    saved: environment.accounts.saved + [environment.accounts.own].compactMap { $0 },
                    onClose: closeChoice,
                    onPick: pick
                )
                    .transition(.move(edge: .bottom))
            }
        }
    }

    private func open(_ choice: MoneyChoice) {
        withAnimation(.snappy(duration: 0.3)) { self.choice = choice }
    }

    private func closeChoice() {
        withAnimation(.snappy(duration: 0.2)) { choice = nil }
    }

    private func pick(_ way: MoneyWay) {
        choice = nil
        goHome { start(way) }
    }

    private func start(_ way: MoneyWay) {
        switch way {
        case .bankDeposit: startBankDeposit()
        case .wallet: sheet = environment.rail == .dollar ? .dollarWallet : .fromWallet
        case .fliqName: sheet = .fliqName
        case .bank(let account): startPayment(to: account)
        case .person(let account): startPersonPayment(to: account)
        case .toWallet(let address): startWithdraw(to: address)
        case .toBank: sheet = .addRecipient
        case .saved: sheet = .send
        }
    }

    /// The same flows Pay to opens, with the recipient already filled in.
    private func pay(_ recipient: RecentRecipient) {
        switch recipient.kind {
        case .bank(let account): startPayment(to: account)
        case .person(let person): startPersonPayment(to: person.nearAccount)
        case .wallet(let wallet): startWithdraw(to: wallet)
        }
    }

    private func leaveSheet(then next: @escaping () -> Void) {
        sheet = nil
        goHome(then: next)
    }

    /// Screens open on Home's stack. From another tab, Home comes up first: pushing in the same moment leaves the new
    /// screen with no safe area, drawn under the status bar.
    private func goHome(then next: @escaping () -> Void) {
        guard tab != .home else { return next() }
        tab = .home
        Task {
            try? await Task.sleep(for: .milliseconds(60))
            next()
        }
    }

    private func makeReceive() -> ReceiveFlow {
        environment.watchForArrival()
        return ReceiveFlow(
            api: environment.deposits,
            vault: environment.vault,
            vaultAccount: environment.profile.name ?? NearNetwork.current.vault,
            name: environment.profile.name,
            network: environment.isLive ? .current : .mainnet
        )
    }

    private func startPayment(to account: VerifiedAccount? = nil, save: Bool = false) {
        let flow = PayFlow(
            api: environment.api,
            activity: environment.activity,
            vault: environment.vault,
            accounts: environment.accounts,
            transfers: environment.transfers,
            startsInLocal: DisplayCurrency.stored() != .usd,
            recovery: environment.recovery
        )
        flow.saveAccount = save
        self.flow = flow
        guard let account else { return environment.router.push(.payNew) }
        flow.recipient.use(account)
        environment.router.push(.payAmount)
    }

    private func startPersonPayment(to account: String?) {
        personFlow = PersonPayFlow(api: environment.api, transfers: environment.transfers, vault: environment.vault, account: account, recovery: environment.recovery)
        environment.router.push(.payPerson)
    }

    /// Opens Pay on the person who asked, straight away, then fills in the amount from the request. A request that
    /// can't be paid steps back out with a reason.
    private func openPayLink() async {
        guard let link = environment.pendingPayLink else { return }
        environment.pendingPayLink = nil
        sheet = nil
        tab = .home
        environment.router.reset()
        startPersonPayment(to: link.name)
        personFlow?.requestCode = link.code
        let opened = personFlow
        do {
            let request = try await environment.api.publicRequest(link)
            guard personFlow === opened else { return }
            if let problem = Self.problem(with: request, me: environment.profile.name) {
                environment.router.reset()
                payLinkProblem = problem
                return
            }
            if opened?.amountText.isEmpty == true { opened?.enterAmount(request.amount) }
        } catch APIError.server(let status, _) where status == 404 {
            environment.router.reset()
            payLinkProblem = "This payment request doesn't exist. Check the link with the person who sent it."
        } catch {
            // Offline: Pay is already open on the right person, so the user can type the amount themselves.
        }
    }

    static func problem(with request: PublicPayRequest, me: String?) -> String? {
        if request.state == "paid" { return "This request has already been paid." }
        if request.state != "open" { return "This request was cancelled." }
        if let me, me == request.nearAccount { return "This is your own request. Send the link to the person paying you." }
        return nil
    }

    private func startWithdraw(to address: String? = nil) {
        guard environment.rail == .vault else { return startWalletSend(to: address ?? "") }
        withdrawFlow = makeWithdraw()
        if let address { withdrawFlow?.pick(address) }
        environment.router.push(.withdraw)
    }

    /// A saved wallet opens on the amount with its network and address already in, so Next goes to Review.
    private func startWithdraw(to wallet: SavedWallet) {
        guard environment.rail == .vault else {
            return startWalletSend(to: wallet.address, chain: WalletChain(rawValue: wallet.chain))
        }
        let flow = makeWithdraw()
        withdrawFlow = flow
        environment.router.push(.withdraw)
        Task { await flow.startFromWallet(wallet) }
    }

    /// The dollar balance sends to a wallet on any network; on Solana fliq pays the network fee.
    private func startWalletSend(to address: String, chain: WalletChain? = nil) {
        guard let dollarAPI = environment.dollarAPI, let transfers = environment.transfers as? DollarTransfers else {
            return walletSendSoon = true
        }
        let model = WalletSendModel(api: dollarAPI, transfers: transfers, sends: environment.sends, wallets: environment.wallets, address: address, chain: chain)
        if model.canContinue { model.toAmount() }
        model.flight = environment.flight
        model.onTaken = { environment.router.resetUnseen() }
        walletSend = model
        environment.router.push(.walletSend)
    }

    private func makeWithdraw() -> WithdrawFlow {
        WithdrawFlow(
            withdrawals: environment.withdrawals,
            sends: environment.sends,
            vault: environment.vault,
            network: environment.isLive ? .current : .testnet,
            wallets: environment.wallets,
            recovery: environment.recovery,
            onLeftVault: {
                await environment.refreshVault()
                await environment.inbox.load()
            }
        )
    }

    /// The pill at the top of Home opens what it is about: the receipt, or where the money is now.
    private func openFlight(_ trip: MoneyInFlight.Trip) {
        let outcome = environment.flight.outcome
        switch trip.source {
        case .bank(let paid):
            guard let payout = paid.payout else { return }
            flow = paid
            switch outcome {
            case .sent: environment.router.push(.payPaid)
            case .returned: environment.router.push(.payRefunded)
            case .moving, .failed: environment.router.push(.receipt(payoutId: payout.payoutId))
            }
        case .wallet(let sent):
            walletSend = sent
            environment.router.push(.walletSend)
        // Home shows a line from Activity itself, and dollars with no line have nothing more to show.
        case .line, .balance: break
        }
        if outcome != .moving { environment.flight.dismiss() }
    }

    private func startBankDeposit() {
        if environment.rail == .dollar, let dollarAPI = environment.dollarAPI {
            nairaTopUp = NairaTopUpModel(
                api: dollarAPI, rate: environment.home.rate(for: .ngn)?.rate, needsIdentity: environment.kyc == .required
            )
            return environment.router.push(.nairaTopUp)
        }
        let deposits = environment.deposits
        let network: NearNetwork = environment.isLive ? .current : .testnet
        let vault = environment.profile.name ?? NearNetwork.current.vault
        let testWallet = environment.pajTestRecipient
        let solana = DepositSource(tokenId: "usdc", chainId: "solana", group: .dollars, fromBank: true)
        let route = network.receivesFromOtherChains ? solana : nil
        bankDeposit = BankDepositFlow(paj: environment.paj, signIn: environment.pajSignIn, deposits: deposits, route: route) {
            if network.receivesFromOtherChains {
                let reserved = try await deposits.reserve(solana, vault: vault)
                return BankDepositDestination(address: reserved.address, deposit: reserved)
            }
            guard let testWallet else { throw Paj.Failure(message: "Bank deposits land in your balance on mainnet. This test build has no wallet set for them.") }
            return BankDepositDestination(address: testWallet, isTestWallet: true)
        }
        bankDeposit?.onPaid = { deposit in
            environment.activity.recordBankDeposit(deposit)
            environment.watchForArrival()
        }
        environment.watchForArrival()
        environment.router.push(.bankDeposit)
    }

    @ViewBuilder
    private func destination(_ route: AppRoute) -> some View {
        switch route {
        case .receipt(let id):
            if let payout = environment.activity.entry(id: id)?.payout {
                receipt(for: payout)
            } else {
                PayoutLoader(id: id) { receipt(for: $0) }
            }
        case .payNew, .payAmount, .payQuote, .payPaid, .payRefunded:
            if let flow { payStep(route, flow) }
        case .payPerson:
            if let personFlow {
                if personFlow.opensAsChat {
                    PersonChatView(flow: personFlow)
                } else {
                    PersonPayView(flow: personFlow) {
                        environment.router.reset()
                        Task { await environment.refreshVault() }
                    }
                }
            }
        case .withdraw, .withdrawTo, .withdrawReview:
            if let withdrawFlow { withdrawStep(route, withdrawFlow) }
        case .bankDeposit:
            if let bankDeposit {
                BankDepositView(flow: bankDeposit) {
                    environment.router.reset()
                    // The user may leave while the money is still moving: Home keeps checking and shows it arriving.
                    environment.watchForArrival()
                    Task {
                        await environment.refreshVault()
                        await environment.refreshActivity()
                    }
                }
            }
        case .nairaTopUp:
            if let nairaTopUp {
                NairaTopUpView(model: nairaTopUp) {
                    environment.router.reset()
                    environment.watchForArrival()
                    Task {
                        await environment.refreshVault()
                        await environment.refreshActivity()
                    }
                }
            }
        case .walletSend:
            if let walletSend {
                WalletSendView(model: walletSend) {
                    environment.router.reset()
                    Task {
                        await environment.refreshVault()
                        await environment.refreshActivity()
                    }
                }
            }
        case .send:
            SendView(
                api: environment.api,
                saved: environment.accounts.saved + [environment.accounts.own].compactMap { $0 },
                onPick: pick,
                onWallet: startWithdraw(to:),
                onManage: { environment.router.push(.settingsAccounts) },
                onScan: { scan = ScanToPayModel(api: environment.api) }
            )
        case .agents: AgentsView(store: environment.agents)
        case .settings: SettingsView()
        case .settingsAccounts: AccountsView(onAdd: { environment.router.push(.settingsAddAccount) })
        case .settingsAddAccount:
            // Saving an account is not a payment: confirm it with the bank, keep it, and go back to the list.
            AddAccountView(api: environment.api) { account in
                if environment.accounts.own == nil { environment.accounts.setOwn(account) } else { environment.accounts.save(account) }
                environment.router.path.removeLast()
            }
        case .settingsSecurity: SecurityView()
        case .settingsNotifications: NotificationsView()
        case .settingsBackup: BackupView()
        case .settingsDailyLimit: DailyLimitView(environment: environment)
        case .invite: InviteView(model: inviteModel())
        case .agentConnect: AgentConnectView(store: environment.agents)
        }
    }

    @ViewBuilder
    private func withdrawStep(_ route: AppRoute, _ flow: WithdrawFlow) -> some View {
        switch route {
        case .withdrawTo: WithdrawToView(flow: flow)
        case .withdrawReview: WithdrawReviewView(flow: flow) { environment.router.reset() }
        default: WithdrawAmountView(flow: flow)
        }
    }

    @ViewBuilder
    private func payStep(_ route: AppRoute, _ flow: PayFlow) -> some View {
        switch route {
        case .payNew: NewAccountView(flow: flow)
        case .payAmount: AmountView(flow: flow)
        case .payQuote: QuoteView(flow: flow)
        case .payPaid:
            if let payout = flow.payout { PaidView(payout: payout, justSent: true) }
        case .payRefunded:
            if let payout = flow.payout {
                RefundedView(payout: payout, quote: flow.quote, onTryAgain: { startPayment(to: flow.verified) })
            }
        case .send, .payPerson, .withdraw, .withdrawTo, .withdrawReview, .bankDeposit, .nairaTopUp, .walletSend, .receipt, .agents, .agentConnect, .settings, .settingsAccounts, .settingsAddAccount, .settingsSecurity, .settingsNotifications, .settingsDailyLimit, .settingsBackup, .invite: EmptyView()
        }
    }


    @ViewBuilder
    private func receipt(for payout: Payout) -> some View {
        switch payout.state {
        case .refunded: RefundedView(payout: payout)
        case .settled: PaidView(payout: payout)
        default: SendingReceipt(payout: payout)
        }
    }
}

/// A payout from the account's history, fetched when its row is opened.
private struct PayoutLoader<Content: View>: View {
    let id: String
    @ViewBuilder let content: (Payout) -> Content
    @Environment(AppEnvironment.self) private var environment
    @State private var payout: Payout?
    @State private var failed = false

    var body: some View {
        Group {
            if let payout {
                content(payout)
            } else if failed {
                Text("Couldn't load this payout. Pull to refresh Activity and try again.")
                    .font(.system(size: 15))
                    .foregroundStyle(Theme.textSecondary)
                    .padding(.top, 60)
                    .fliqScreen("Payout")
            } else {
                ProgressView().padding(.top, 80).fliqScreen("Payout")
            }
        }
        .task {
            do { payout = try await environment.api.payout(id: id) } catch { failed = true }
        }
    }
}

/// A payout from Activity that is still moving or did not settle: the same receipt as the Activity detail sheet,
/// with the bank's logo, what happened when, and every fact, so it can be shared.
private struct SendingReceipt: View {
    let payout: Payout
    @Environment(AppEnvironment.self) private var environment

    var body: some View {
        let started = environment.activity.entry(id: payout.payoutId)?.startedAt ?? payout.history.first?.at ?? .now
        let entry = ActivityStore.Entry(payout: payout, source: .mine, startedAt: started)
        ActivityDetailSheet(line: ActivityLine(.local(entry), institutions: environment.activity.institutions), closes: false)
            .toolbarTitleDisplayMode(.inline)
            .navigationTitle("Receipt")
            .background(Theme.ground.ignoresSafeArea())
    }
}

