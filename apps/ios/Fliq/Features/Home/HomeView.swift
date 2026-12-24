import SwiftUI

struct HomeView: View {
    @State var model: HomeModel
    var onMenu: () -> Void = {}
    var onQR: () -> Void = {}
    var onRefresh: () async -> Void = {}
    var activity: ActivityStore?
    var onSeeAll: () -> Void = {}
    var onOpenPayout: (String) -> Void = { _ in }
    var onAddMoney: () -> Void = {}
    var onSend: () -> Void = {}
    var onGetPaid: () -> Void = {}
    var onSendToBank: () -> Void = {}
    var onEarn: () -> Void = {}
    var onInvite: () -> Void = {}
    var onPlus: () -> Void = {}
    var onOpenFlight: (MoneyInFlight.Trip) -> Void = { _ in }
    @State private var selected: ActivityLine?
    @Environment(AppEnvironment.self) private var environment
    /// Remembered on this iPhone, so the balance stays hidden after the app is closed.
    @AppStorage("home.hidesBalance") private var hidesBalance = false
    /// Dollars, or a local currency at the live payout rate. Remembered on this iPhone.
    @AppStorage(DisplayCurrency.storageKey) private var shown: DisplayCurrency = .usd
    /// The Christmas look: lights along the top of the panel, snow inside it, a hat on the photo.
    @FestiveLook private var festive
    @Environment(\.scenePhase) private var scenePhase
    /// The header drops this far under the lights. The balance moves up by the same, so the panel keeps its height.
    private var lightsDrop: CGFloat { festive ? 14 : 0 }

    private var isMoving: Bool { activity?.lines.contains { $0.outcome == .moving } ?? false }

    var body: some View {
        GeometryReader { proxy in
            ScrollView {
                VStack(spacing: 0) {
                    VStack(spacing: 0) {
                        walletPanel(safeTop: proxy.safeAreaInsets.top)
                        HomeCards(history: activity?.history ?? [], rate: model.rate(for: .ngn), onSend: onSendToBank, onGetPaid: onGetPaid, onEarn: onEarn, onInvite: onInvite, onPlus: onPlus)
                            .padding(.top, 20)
                        Spacer(minLength: hasFinished ? 24 : 14)
                    }
                    .frame(minHeight: max(0, proxy.size.height - (hasFinished ? Self.recentPeek : Self.emptyPeek)))
                    VStack(spacing: 12) {
                        // Money on its way gets its own live card, so Recent shows what has finished.
                        let lines = activity?.lines ?? []
                        let pilled = environment.flight.outcome == .moving ? lines.first(where: environment.flight.shows)?.id : nil
                        let finished = lines.filter { $0.outcome != .moving && $0.id != pilled }.prefix(4)
                        HomeRecentCard(
                            lines: Array(finished), isEmpty: activity?.hasLoaded ?? true, isStarting: lines.contains { $0.outcome == .moving } || pilled != nil,
                            onSeeAll: onSeeAll
                        ) { selected = $0 }
                        ForEach(lines.filter { $0.outcome == .moving && !environment.flight.shows($0) && !environment.flight.hasEnded($0) }.prefix(2)) { line in
                            HomeInProgressCard(line: line) { selected = $0 }
                                .transition(.move(edge: .bottom).combined(with: .opacity))
                        }
                        RefundCard(inbox: model.inbox)
                        WalletArrivedCard(inbox: model.inbox)
                    }
                    .padding(.horizontal, 16)
                    .padding(.bottom, 12)
                    .animation(.smooth(duration: 0.3), value: activity?.rows)
                }
            }
            .scrollIndicators(.hidden)
            .ignoresSafeArea(.container, edges: .top)
            .minimizesTabBar(environment)
            .refreshable {
                await onRefresh()
                await model.load()
            }
        }
        .background(Theme.ground.ignoresSafeArea())
        .overlay(alignment: .top) { flightPill }
        .onChange(of: activity?.rows, initial: true) { environment.syncFlight() }
        .onChange(of: activity?.hasLoaded) { environment.syncFlight() }
        .onChange(of: environment.flight.trip == nil) { _, free in
            if free { environment.syncFlight() }
        }
        .task { await model.load() }
        // While something is on its way, Home checks every few seconds, so the card turns into a Recent row when it lands.
        .task(id: isMoving || environment.flight.isExpecting) {
            while isMoving || environment.flight.isExpecting, !Task.isCancelled {
                try? await Task.sleep(for: .seconds(4))
                await onRefresh()
            }
        }
        .sheet(item: $selected) { line in
            ActivityDetailSheet(line: line, onReceipt: onOpenPayout)
                .presentationDragIndicator(.visible)
                .presentationCornerRadius(32)
                .presentationBackground(Theme.sheet)
        }
    }

    private var header: some View {
        HStack {
            Button(action: onMenu) {
                Group {
                    if let photo = model.photoURL {
                        PersonAvatar(name: model.me?.displayName ?? "f", photoURL: photo, size: 36)
                    } else {
                        Circle()
                            .fill(Theme.surfaceRaised)
                            .frame(width: 36, height: 36)
                            .overlay(Icon("person.fill", size: 18).foregroundStyle(Theme.textSecondary))
                    }
                }
                .santaHat(festive, avatar: 36)
            }
            .accessibilityLabel("Profile")
            Spacer()
            HStack(spacing: 6) {
                Wordmark()
                if environment.plan?.isOn == true { PlusTag() }
            }
                .opacity(environment.flight.isOnHome ? 0 : 1)
                .blur(radius: environment.flight.isOnHome ? 6 : 0)
                .animation(.smooth(duration: 0.3), value: environment.flight.isOnHome)
            Spacer()
            Button(action: onQR) {
                Icon("qrcode", size: 22)
                    .foregroundStyle(Theme.textSecondary)
                    .frame(width: 32, height: 32)
            }
            .accessibilityLabel("Receive with a QR code")
            .accessibilityIdentifier("home.qr")
        }
        .padding(.horizontal, 24)
        .padding(.top, 16 + lightsDrop)
    }

    /// Money on its way, out or in, sits where the name is, and stays there while Home scrolls.
    private var flightPill: some View {
        ZStack {
            if environment.flight.isOnHome, let trip = environment.flight.trip {
                FlightPill(flight: environment.flight, trip: trip, hidesAmount: hidesBalance) {
                    if case .line(let line) = trip.source {
                        selected = activity?.lines.first(where: environment.flight.shows) ?? line
                        if environment.flight.outcome != .moving { environment.flight.dismiss() }
                    } else {
                        onOpenFlight(trip)
                    }
                }
                .id(trip.id)
                .transition(.scale(scale: 0.9).combined(with: .opacity))
            }
        }
        .animation(.snappy(duration: 0.35), value: environment.flight.trip?.id)
        .padding(.horizontal, 68)
        .padding(.top, 13 + lightsDrop)
    }

    static let hiddenAmount = "••••"
    /// How much of Recent shows above the tab bar before scrolling: its heading and about two and a half rows.
    static let recentPeek: CGFloat = 228
    /// The empty Recent card fits whole above the tab bar.
    static let emptyPeek: CGFloat = 264

    private var hasFinished: Bool { activity?.lines.contains { $0.outcome != .moving } ?? false }

    /// The top of Home is one glass panel (23 Dec 2026), edge to edge from the top of the screen down past the two
    /// buttons: the header, the balance, the rate, Add money and Send. It stays dark glass in light mode too.
    private func walletPanel(safeTop: CGFloat) -> some View {
        let shape = UnevenRoundedRectangle(bottomLeadingRadius: 64, bottomTrailingRadius: 64, style: .continuous)
        // The same dark tint in both modes, so the panel is the one deep glass whatever the page behind it.
        let tint = Color.black.opacity(0.6)
        return VStack(spacing: 0) {
            header
            balance.padding(.top, 64 - lightsDrop)
            actions
                .padding(.horizontal, 20)
                .padding(.top, 52)
        }
        .padding(.top, safeTop)
        .padding(.bottom, 52)
        .frame(maxWidth: .infinity)
        .overlay(alignment: .top) {
            if festive { FairyLights().padding(.top, max(0, safeTop - 6)) }
        }
        .background {
            Color.clear.fliqGlass(shape, tint: tint)
                .overlay {
                    // The light the inspo has: a soft highlight in the top left corner and a sheen that fades out
                    // by the buttons, so the panel is not one flat shade.
                    ZStack(alignment: .topLeading) {
                        LinearGradient(colors: [Color.white.opacity(0.07), .clear], startPoint: .top, endPoint: UnitPoint(x: 0.5, y: 0.7))
                        Circle()
                            .fill(Color.white.opacity(0.12))
                            .frame(width: 320, height: 320)
                            .blur(radius: 90)
                            .offset(x: -120, y: -140)
                        if festive { Snowfall(isRunning: scenePhase == .active) }
                    }
                    .clipShape(shape)
                    .allowsHitTesting(false)
                }
        }
        .environment(\.colorScheme, .dark)
    }

    private var actions: some View {
        HStack(spacing: 10) {
            Button(action: onAddMoney) { IconLabel("Add money", icon: "plus") }
                .buttonStyle(PrimaryButtonStyle(filled: true, capsule: true))
                .accessibilityIdentifier("home.addMoney")
            Button(action: onSend) { IconLabel("Send", icon: "paperplane") }
                .buttonStyle(PrimaryButtonStyle(capsule: true))
                .accessibilityIdentifier("home.send")
        }
    }

    private var balance: some View {
        VStack(spacing: 10) {
            Button { hidesBalance.toggle() } label: {
                IconLabel("Balance", icon: hidesBalance ? "eye.slash" : "eye")
                    .labelStyle(TrailingIconLabelStyle())
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.textSecondary)
                    .padding(.horizontal, 12)
                    .frame(minHeight: 36)
                    .contentShape(Capsule())
            }
            .buttonStyle(.pressable)
            .accessibilityLabel(hidesBalance ? "Show balance" : "Hide balance")
            .accessibilityIdentifier("home.hideBalance")

            Menu {
                Picker("Show balance in", selection: $shown) {
                    ForEach(DisplayCurrency.allCases) { currency in
                        Text("\(currency.name) (\(currency.symbol))").tag(currency)
                    }
                }
            } label: {
                HStack(alignment: .firstTextBaseline, spacing: 2) {
                    Text(symbol)
                        .font(.system(size: 30, weight: .light))
                        .foregroundStyle(Theme.textSecondary)
                    Text(hidesBalance ? Self.hiddenAmount : amount)
                        .font(Theme.hero())
                        .tracking(-0.8)
                        .foregroundStyle(Theme.textPrimary)
                        .contentTransition(.numericText())
                        .minimumScaleFactor(0.5)
                        .lineLimit(1)
                    Icon("chevron.down", size: 14)
                        .foregroundStyle(Theme.textTertiary)
                        .padding(.leading, 6)
                }
                // Before the first balance is ever read, a placeholder: a $0 here looks like an empty vault.
                .redacted(reason: model.isBalanceKnown ? [] : .placeholder)
                .padding(.horizontal, 24)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .animation(.snappy(duration: 0.25), value: hidesBalance)
            .animation(.snappy(duration: 0.25), value: shown)
            .accessibilityElement(children: .combine)
            .accessibilityLabel(hidesBalance ? "Balance hidden" : symbol + amount)
            .accessibilityHint("Change the currency")
            .accessibilityIdentifier("home.currency")

            ratePill
        }
    }

    /// The local rate being shown, or nil while dollars are shown or the rate hasn't landed yet.
    private var localRate: Rate? { shown.local.flatMap(model.rate(for:)) }

    /// Falls back to dollars until a rate is known, so the balance never shows a made-up figure.
    private var symbol: String { localRate == nil ? "$" : shown.symbol }

    private var amount: String {
        guard let local = shown.local, let value = model.balance(in: local) else { return Money.dollars(model.balance) }
        return Money.grouped(value)
    }

    /// The corridors fliq pays out to, in the order the pill walks through them while dollars are shown.
    static let pillCurrencies: [Currency] = [.ngn, .kes, .ghs]
    @State private var pillIndex = 0

    /// The pill quotes the currency on screen, or walks through every payout currency while dollars are shown.
    private var pillCurrency: Currency {
        if let local = shown.local { return local }
        let known = Self.pillCurrencies.filter { model.rate(for: $0) != nil }
        guard !known.isEmpty else { return .ngn }
        return known[pillIndex % known.count]
    }

    @ViewBuilder
    private var ratePill: some View {
        if let rate = model.rate(for: pillCurrency) {
            let value = Text(Money.rate(rate.rate, rate.currency))
                .fontWeight(.medium)
                .foregroundStyle(Theme.textPrimary)
            Group {
                if localRate != nil, !hidesBalance {
                    let dollars = Text("$" + Money.dollars(model.balance)).fontWeight(.medium).foregroundStyle(Theme.textPrimary)
                    Text("\(dollars) · $1 = \(value)")
                } else {
                    Text("$1 = \(value)")
                }
            }
            .font(.system(size: 13))
            .foregroundStyle(Theme.textSecondary)
            // Only the words change; the capsule stays put and eases to the new width.
            .contentTransition(.numericText())
            .padding(.horizontal, 16)
            .frame(height: 36)
            .fliqGlass(Capsule())
            .animation(.smooth(duration: 0.45), value: pillCurrency)
            .padding(.top, 14)
            // Every three seconds the next corridor, so Home shows Kenya and Ghana as well as Nigeria.
            .task(id: shown) {
                guard shown.local == nil else { return }
                while !Task.isCancelled {
                    try? await Task.sleep(for: .seconds(3))
                    pillIndex += 1
                }
            }
        } else if model.rateFailed(for: pillCurrency) {
            Text("Rate unavailable")
                .font(.system(size: 13))
                .foregroundStyle(Theme.textTertiary)
                .frame(height: 36)
                .padding(.top, 14)
        } else {
            Capsule()
                .fill(Theme.surface)
                .frame(width: 200, height: 36)
                .padding(.top, 14)
        }
    }
}

private struct TrailingIconLabelStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 8) {
            configuration.title
            configuration.icon
        }
    }
}

#Preview {
    HomeView(model: HomeModel(api: AppEnvironment.preview.api, vault: AppEnvironment.preview.vault))
}
