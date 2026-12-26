import SwiftUI

/// Between the buttons and Recent: one short card at a time, each with a title, a line and a small moving picture.
/// The whole card opens what it is about. The month's numbers hide and show with the balance.
struct HomeCards: View {
    let history: [ActivityItem]
    let rate: Rate?
    let onSend: () -> Void
    let onGetPaid: () -> Void
    let onEarn: () -> Void
    var onInvite: () -> Void = {}
    var onPlus: () -> Void = {}
    @Environment(AppEnvironment.self) private var environment
    @AppStorage("home.hidesBalance") private var hidesBalance = false
    @State private var page = 0

    enum Page: Int, CaseIterable { case wrapped, oldBalance, move, verify, cashOut, getPaid, earn, invite, plus, month }

    enum Sheet: String, Identifiable {
        case oldBalance, move, verify
        var id: String { rawValue }
    }

    @State private var sheet: Sheet?
    /// fliq Wrapped opens over the whole screen, like a story.
    @State private var showsWrapped = false

    static let height: CGFloat = 104
    static let dwell: Duration = .seconds(6)

    private var pages: [Page] {
        Page.allCases.filter { page in
            switch page {
            // First in the row while the season is on and there is a year to show.
            case .wrapped: environment.wrapped?.available == true
            case .oldBalance: environment.rail == .dollar && environment.oldVault.balance >= OldBalance.smallest
            case .move: environment.dollarAPI != nil && environment.rail == .vault
            case .verify: environment.rail == .dollar && environment.kyc == .required
            case .cashOut: true
            case .getPaid: environment.profile.name != nil
            case .earn: environment.rail == .dollar && environment.earn?.enabled == true
            case .invite: environment.referrals?.enabled == true && environment.referrals?.link != nil
            case .plus: environment.plan?.enabled == true && environment.plan?.isOn == false
            // Nothing to sum up before the first transaction.
            case .month: !history.isEmpty
            }
        }
    }

    var body: some View {
        VStack(spacing: 10) {
            TabView(selection: $page) {
                ForEach(pages, id: \.rawValue) { card($0).tag($0.rawValue).padding(.horizontal, 16) }
            }
            .tabViewStyle(.page(indexDisplayMode: .never))
            .frame(height: Self.height)
            .swipeOwnScroll()
            // Moves on by itself. Keyed on the page, so a swipe by hand restarts the wait instead of jumping right after.
            .task(id: page) {
                try? await Task.sleep(for: Self.dwell)
                guard !Task.isCancelled, pages.count > 1, let at = pages.firstIndex(where: { $0.rawValue == page }) else { return }
                withAnimation(.smooth(duration: 0.5)) { page = pages[(at + 1) % pages.count].rawValue }
            }
            if pages.count > 1 {
                HStack(spacing: 6) {
                    ForEach(pages, id: \.rawValue) { item in
                        Capsule()
                            .fill(item.rawValue == page ? Theme.textPrimary : Theme.textTertiary)
                            .frame(width: item.rawValue == page ? 16 : 6, height: 6)
                    }
                }
                .animation(.snappy(duration: 0.2), value: page)
                .accessibilityHidden(true)
            }
        }
        .task(id: environment.rail) {
            await environment.refreshKyc()
            await environment.refreshEarn()
            await environment.refreshReferrals()
            await environment.refreshPlan()
            await environment.refreshWrapped()
        }
        .fullScreenCover(isPresented: $showsWrapped) {
            if let wrapped = environment.wrapped {
                WrappedView(story: WrappedStory(wrapped, account: wrappedAccount))
            }
        }
        .sheet(item: $sheet) { sheet in
            Group {
                switch sheet {
                case .oldBalance: MoveOldBalanceSheet().fittedSheet()
                case .move: MoveDollarsSheet(balance: environment.vault.balance).fittedSheet()
                case .verify:
                    if let api = environment.dollarAPI {
                        VerifyIdentitySheet(api: api) { environment.kycSaved(name: $0) }.presentationDetents([.large])
                    }
                }
            }
            .presentationDragIndicator(.visible)
            .presentationCornerRadius(32)
            .presentationBackground(Theme.sheet)
        }
        // The year arrives a moment after Home does. When it does, its card comes to the front.
        .onChange(of: environment.wrapped?.available) { _, isOn in
            if isOn == true { withAnimation(.smooth(duration: 0.5)) { page = Page.wrapped.rawValue } }
        }
        .onAppear { showFirst(of: pages) }
        .onChange(of: pages) { _, now in showFirst(of: now) }
    }

    /// The move and verify cards come and go with the account, so the page shown must still be one of the cards.
    private func showFirst(of now: [Page]) {
        if !now.contains(where: { $0.rawValue == page }) { page = now.first?.rawValue ?? Page.cashOut.rawValue }
    }

    /// The name on the receipts: the fliq name, or the person's own name before they have one.
    private var wrappedAccount: String {
        if let name = environment.profile.name { return FliqName.display(name) }
        return environment.profile.displayName ?? "fliq"
    }

    @ViewBuilder
    private func card(_ page: Page) -> some View {
        let isShown = page.rawValue == self.page
        switch page {
        case .wrapped:
            if let wrapped = environment.wrapped {
                tappable(page, action: { showsWrapped = true }) {
                    HomeCard(title: "Your \(String(wrapped.year)) on fliq", detail: "See the receipt for your year") {
                        WrappedArt(year: wrapped.year, isRunning: isShown)
                    }
                }
            }
        case .cashOut:
            tappable(page, action: onSend) {
                HomeCard(title: "Pay any Nigerian bank", detail: rate.map { "$1 = \(Money.rate($0.rate, $0.currency)) right now" } ?? "Just paste the account number") {
                    CashOutArt(isRunning: isShown)
                }
            }
        case .getPaid:
            tappable(page, action: onGetPaid) {
                HomeCard(title: "Get paid by name", detail: "Just share \(FliqName.display(environment.profile.name ?? ""))") {
                    CoinScene(isRunning: isShown, still: 3) { context, size, t in
                        CoinHeap(size: size, radius: 18).coins(at: t).forEach { $0.draw(in: context) }
                    }
                }
            }
        case .earn:
            if let earn = environment.earn {
                tappable(page, action: onEarn) { earnCard(earn, isShown: isShown) }
            }
        case .invite:
            if let referrals = environment.referrals {
                tappable(page, action: { onInvite() }) {
                    // During a limited offer the second line says so and when it ends.
                    let detail = referrals.offer.map { "\($0.title). \($0.endsLine())" } ?? "Share your link, you both get points"
                    HomeCard(title: "Earn \(PlanOverview.points(referrals.inviterPoints)) per friend", detail: detail) {
                        InviteArt(isChristmas: referrals.offer?.isChristmas == true).padding(.trailing, 22)
                    }
                }
            }
        case .plus:
            if let plan = environment.plan {
                tappable(page, action: { onPlus() }) {
                    HomeCard(title: "Get fliq Plus", detail: "\(plan.plus.coveredSends) covered sends and \(plan.plus.pointsMultiplier)× points for \(plan.price)") {
                        PlusArt().padding(.trailing, 22)
                    }
                }
            }
        case .month: monthCard
        case .oldBalance:
            tappable(page, action: { sheet = .oldBalance }) {
                HomeCard(title: "$\(Money.dollars(environment.oldVault.balance)) to add", detail: "Waiting in your old balance") { moving(isShown) }
            }
        case .move:
            let balance = environment.vault.balance
            tappable(page, action: { sheet = .move }) {
                HomeCard(
                    title: "Move to your dollar wallet",
                    detail: balance == .zero ? "One Face ID, faster sends" : hidesBalance ? "One Face ID moves it all" : "One Face ID moves your $\(Money.dollars(balance))"
                ) { moving(isShown) }
            }
        case .verify:
            tappable(page, action: { sheet = .verify }) {
                HomeCard(title: "Verify to add naira", detail: "Level 1 of 2, about a minute") {
                    LevelRing(progress: 0.08, icon: "checkmark.shield")
                        .frame(width: 60, height: 60)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .trailing)
                        .padding(.trailing, 22)
                }
            }
        }
    }

    /// Before anything is in, the best rate on offer. After, what is earning and what it has made.
    private func earnCard(_ earn: EarnOverview, isShown: Bool) -> some View {
        let made = Money.dollars(TokenAmount(decimalString: earn.earnedUsd) ?? .zero)
        return HomeCard(
            title: !earn.hasMoney ? "Earn on your dollars" : hidesBalance ? "Earning" : "$\(Money.dollars(earn.balance)) earning",
            detail: !earn.hasMoney ? "Up to \(EarnRate.percent(earn.bestApy ?? "0")) a year"
                : hidesBalance ? "\(EarnRate.percent(earn.apy)) a year" : "+$\(made) at \(EarnRate.percent(earn.apy)) a year"
        ) {
            CoinScene(isRunning: isShown, still: 4) { context, size, t in
                CoinStacks(size: size, radius: 19).coins(at: t).forEach { $0.draw(in: context) }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("home.earn")
    }

    private var monthCard: some View {
        let summary = MonthSummary(history: history)
        let banked = summary.cashedOutNaira > 0 ? ", \(Money.local(summary.cashedOutNaira, .ngn)) of it to banks" : ""
        let month = Date.now.formatted(.dateTime.month(.wide))
        return HomeCard(
            title: hidesBalance ? "Your \(month)" : "+$\(Self.dollars(summary.moneyIn)) in \(month)",
            detail: hidesBalance ? "In and out, day by day" : "$\(Self.dollars(summary.moneyOut)) out\(banked)"
        ) {
            MonthBars(days: summary.days, total: Calendar.current.range(of: .day, in: .month, for: .now)?.count ?? 31, muted: hidesBalance)
                .padding(.vertical, 26)
                .padding(.trailing, 20)
        }
        .animation(.snappy(duration: 0.25), value: hidesBalance)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("home.card.month")
    }

    private func moving(_ isShown: Bool) -> some View {
        CoinScene(isRunning: isShown, still: 1.9) { context, size, t in
            CoinMove(size: size, radius: 21).coins(at: t).forEach { $0.draw(in: context) }
        }
    }

    private static func dollars(_ value: Decimal) -> String {
        value.formatted(.number.precision(.fractionLength(2)).locale(Locale(identifier: "en_US")))
    }

    /// The whole card is the button, so each card reads as a short ad that leads straight to the feature.
    private func tappable(_ page: Page, action: @escaping () -> Void, @ViewBuilder card: () -> some View) -> some View {
        let card = card()
        return Button(action: action) { card.contentShape(RoundedRectangle(cornerRadius: HomeCardShape.radius)) }
            .buttonStyle(.pressable(scale: 0.98))
            .accessibilityIdentifier("home.card.\(page)")
    }
}

enum HomeCardShape {
    static let radius: CGFloat = 26
}

/// A flat card: what it is, one line about it, and a picture on the right that runs to the card's edges.
struct HomeCard<Art: View>: View {
    let title: String
    let detail: String
    @ViewBuilder let art: Art

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: HomeCardShape.radius, style: .continuous)
        HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 4) {
                Text(title)
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Theme.textPrimary)
                Text(detail)
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.textSecondary)
            }
            .monospacedDigit()
            .lineLimit(2)
            .minimumScaleFactor(0.8)
            .multilineTextAlignment(.leading)
            .contentTransition(.numericText())
            .frame(maxWidth: .infinity, alignment: .leading)
            art.frame(width: 158)
        }
        .padding(.leading, 20)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Theme.surface, in: shape)
        .clipShape(shape)
        .overlay(shape.strokeBorder(Theme.wash(0.06)))
    }
}

/// The fliq mark with the Plus badge, as on the Plus sheet.
private struct PlusArt: View {
    var body: some View {
        ZStack(alignment: .bottomTrailing) {
            Image("FliqMark")
                .resizable()
                .scaledToFit()
                .frame(width: 26, height: 26)
                .frame(width: 54, height: 54)
                .background(Theme.inverse, in: RoundedRectangle(cornerRadius: 15, style: .continuous))
            Icon("plus", size: 12)
                .foregroundStyle(Theme.textPrimary)
                .frame(width: 22, height: 22)
                .background(Theme.surfaceRaised, in: Circle())
                .overlay(Circle().strokeBorder(Theme.card, lineWidth: 2))
                .offset(x: 6, y: 6)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .trailing)
        .accessibilityHidden(true)
    }
}

/// Two friends side by side, the second still an outline: the invite that has not been sent yet.
private struct InviteArt: View {
    var isChristmas = false
    @Environment(AppEnvironment.self) private var environment
    @FestiveLook private var festive

    var body: some View {
        HStack(spacing: -12) {
            PersonAvatar(name: environment.profile.displayName ?? environment.profile.name ?? "you", size: 48)
                .overlay(Circle().strokeBorder(Theme.card, lineWidth: 3))
                .santaHat(festive && isChristmas, avatar: 48)
            Circle()
                .strokeBorder(style: StrokeStyle(lineWidth: 1.5, dash: [4, 4]))
                .foregroundStyle(Theme.textTertiary)
                .overlay(Icon("plus", size: 18).foregroundStyle(Theme.textSecondary))
                .frame(width: 48, height: 48)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .trailing)
        .accessibilityHidden(true)
    }
}

/// Dollars rolling toward a bank and turning into naira on the way. The bank changes as they arrive.
private struct CashOutArt: View {
    let isRunning: Bool
    private static let banks = ["Bank-opay", "Bank-gtbank", "Bank-access-bank", "Bank-kuda", "Bank-moniepoint"]

    var body: some View {
        CoinScene(isRunning: isRunning, still: 3.1) { context, size, t in
            let bank = CGPoint(x: size.width - 43, y: size.height / 2), radius: CGFloat = 23
            let crossing = CoinCrossing(
                from: .token("USDC"), to: .cash("₦"), radius: 13,
                start: CGPoint(x: 14, y: bank.y), end: bank, fadesIn: true, turnsAt: 0.2
            )
            crossing.coins(at: t).reversed().forEach { $0.draw(in: context) }

            // Each coin that goes in nudges the bank, and every second one turns it over to the next.
            let arrived = CoinCrossing.arrived(at: t)
            let swell = arrived.ago < 0.45 ? 1 + 0.08 * sin(arrived.ago / 0.45 * .pi) : 1
            let turns = arrived.count > 0 && arrived.count.isMultiple(of: 2)
            let turn = turns ? CoinDance.smooth((arrived.ago - 0.25) / 0.5) : 1
            let next = arrived.count / 2
            let index = turns && turn < 0.5 ? next - 1 : next
            var place = context
            place.translateBy(x: bank.x, y: bank.y)
            place.scaleBy(x: swell * max(0.02, abs(cos(turn * .pi))), y: swell)
            let disc = CGRect(x: -radius, y: -radius, width: radius * 2, height: radius * 2)
            place.fill(Path(ellipseIn: disc.insetBy(dx: -4, dy: -4)), with: .color(Theme.surface))
            place.clip(to: Path(ellipseIn: disc))
            place.fill(Path(disc), with: .color(.white))
            place.draw(context.resolve(Image(Self.banks[index % Self.banks.count])), in: disc.insetBy(dx: -2.5, dy: -2.5))
        }
    }
}

/// One thin bar per day of the month, as tall as the running total of money in less money out by that day, so the
/// row traces how the month went. Today is bright; days still to come stay low and faint.
private struct MonthBars: View {
    let days: [MonthSummary.Day]
    let total: Int
    let muted: Bool

    static let barWidth: CGFloat = 3.5
    static let floor = 0.14

    var body: some View {
        let levels = muted ? days.map { _ in Self.floor } : Self.levels(days)
        GeometryReader { proxy in
            let count = max(total, days.count, 1)
            let gap = count > 1 ? (proxy.size.width - Self.barWidth * CGFloat(count)) / CGFloat(count - 1) : 0
            HStack(alignment: .bottom, spacing: max(1, gap)) {
                ForEach(0..<count, id: \.self) { index in
                    let level = index < levels.count ? levels[index] : Self.floor
                    Capsule()
                        .fill(color(at: index))
                        .frame(width: Self.barWidth, height: max(Self.barWidth, proxy.size.height * level))
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
        }
        .accessibilityHidden(true)
    }

    private func color(at index: Int) -> Color {
        if index >= days.count { return Theme.wash(0.07) }
        if muted { return Theme.wash(0.16) }
        return index == days.count - 1 ? Theme.textPrimary : Theme.wash(0.26)
    }

    /// Each day's running total scaled between the floor and the full height.
    static func levels(_ days: [MonthSummary.Day]) -> [Double] {
        var running: Decimal = 0
        let totals = days.map { day -> Double in
            running += day.moneyIn - day.moneyOut
            return NSDecimalNumber(decimal: running).doubleValue
        }
        let low = min(0, totals.min() ?? 0)
        let high = max(0, totals.max() ?? 0)
        guard high > low else { return totals.map { _ in floor } }
        return totals.map { floor + (1 - floor) * ($0 - low) / (high - low) }
    }
}
