import SwiftUI

/// Between the buttons and Recent: this month with a day-by-day chart, then getting paid by name and cashing out at
/// the live rate. The month's numbers hide and show with the balance.
struct HomeCards: View {
    let history: [ActivityItem]
    let rate: Rate?
    let onSend: () -> Void
    let onGetPaid: () -> Void
    @Environment(AppEnvironment.self) private var environment
    @State private var page = 0

    enum Page: Int, CaseIterable { case oldBalance, move, verify, earn, month, getPaid, cashOut }

    enum Sheet: String, Identifiable {
        case oldBalance, move, verify
        var id: String { rawValue }
    }

    @State private var sheet: Sheet?

    static let height: CGFloat = 184
    static let dwell: Duration = .seconds(5)

    private var pages: [Page] {
        Page.allCases.filter { page in
            switch page {
            case .oldBalance: environment.rail == .dollar && environment.oldVault.balance >= OldBalance.smallest
            case .move: environment.dollarAPI != nil && environment.rail == .vault
            case .verify: environment.rail == .dollar && environment.kyc == .required
            case .earn: environment.rail == .dollar && environment.earn?.enabled == true
            case .getPaid: environment.profile.name != nil
            case .month, .cashOut: true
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
                guard !Task.isCancelled, let at = pages.firstIndex(where: { $0.rawValue == page }) else { return }
                withAnimation(.smooth(duration: 0.5)) { page = pages[(at + 1) % pages.count].rawValue }
            }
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
        .task(id: environment.rail) {
            await environment.refreshKyc()
            await environment.refreshEarn()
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
            .presentationBackground(Color(hex: 0x161616))
        }
        .onAppear { showFirst(of: pages) }
        .onChange(of: pages) { _, now in showFirst(of: now) }
    }

    /// The move and verify cards come and go with the account, so the page shown must still be one of the cards.
    private func showFirst(of now: [Page]) {
        if !now.contains(where: { $0.rawValue == page }) { page = now.first?.rawValue ?? Page.month.rawValue }
    }

    @ViewBuilder
    private func card(_ page: Page) -> some View {
        switch page {
        case .month: MonthCard(history: history)
        case .getPaid: if let name = environment.profile.name { tappable(GetPaidCard(name: name), action: onGetPaid) }
        case .cashOut: tappable(CashOutCard(rate: rate), action: onSend)
        case .oldBalance: tappable(OldBalanceCard(balance: environment.oldVault.balance)) { sheet = .oldBalance }
        case .move: tappable(MoveDollarsCard(balance: environment.vault.balance)) { sheet = .move }
        case .verify: tappable(VerifyIdentityCard()) { sheet = .verify }
        case .earn: if let earn = environment.earn { tappable(EarnCard(overview: earn)) { environment.router.push(.earn) } }
        }
    }

    /// The whole card is the button, so each card reads as a short ad that leads straight to the feature.
    private func tappable(_ card: some View, action: @escaping () -> Void) -> some View {
        Button(action: action) { card.contentShape(RoundedRectangle(cornerRadius: 28)) }
            .buttonStyle(.pressable(scale: 0.98))
    }
}

/// This month so far, laid out like a balance: dollars in as the big figure, out and cashed out beside it, and a
/// thin bar per day tracing the running total. Hidden with the balance.
struct MonthCard: View {
    let history: [ActivityItem]
    @AppStorage("home.hidesBalance") private var hidesBalance = false

    var body: some View {
        let summary = MonthSummary(history: history)
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 8) {
                Text("In this \(Date.now.formatted(.dateTime.month(.wide)))")
                    .font(.system(size: 15))
                    .foregroundStyle(Theme.textTertiary)
                    .fixedSize()
                chip(hidesBalance ? "Out \(HomeView.hiddenAmount)" : "Out $" + Self.dollars(summary.moneyOut))
            }
            HStack(alignment: .lastTextBaseline) {
                amount(summary.moneyIn)
                Spacer(minLength: 12)
                cashedOut(summary)
            }
            .padding(.top, 4)
            Spacer(minLength: 8)
            MonthBars(days: summary.days, total: Self.daysInMonth, muted: hidesBalance)
                .frame(height: 58)
        }
        .modifier(HomeCardStyle(tint: Color(hex: 0x5A50FF)))
        .animation(.snappy(duration: 0.25), value: hidesBalance)
        .accessibilityElement(children: .combine)
    }

    /// Dollars bright, cents dimmed, the way a balance reads at a glance.
    private func amount(_ value: Decimal) -> some View {
        let text = Self.dollars(value)
        let dot = text.firstIndex(of: ".") ?? text.endIndex
        return Group {
            if hidesBalance {
                Text(HomeView.hiddenAmount).foregroundStyle(Theme.textPrimary)
            } else {
                Text("$" + text[..<dot]).foregroundStyle(Theme.textPrimary) + Text(text[dot...]).foregroundStyle(Theme.textTertiary)
            }
        }
        .font(.system(size: 42, weight: .bold))
        .monospacedDigit()
        .lineLimit(1)
        .minimumScaleFactor(0.6)
        .contentTransition(.numericText())
    }

    private func chip(_ title: String) -> some View {
        HStack(spacing: 4) {
            Icon("arrow.up.right", size: 10)
            Text(title).monospacedDigit()
        }
        .font(.system(size: 12, weight: .semibold))
        .foregroundStyle(Theme.textSecondary)
        .padding(.horizontal, 8)
        .frame(height: 22)
        .background(Color.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 7))
    }

    private func cashedOut(_ summary: MonthSummary) -> some View {
        VStack(alignment: .trailing, spacing: 2) {
            Text(hidesBalance ? HomeView.hiddenAmount : summary.cashOuts > 0 ? Money.local(summary.cashedOutNaira, .ngn) : "₦0")
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Theme.textSecondary)
                .monospacedDigit()
            Text(summary.cashOuts == 1 ? "cashed out · 1 time" : "cashed out · \(summary.cashOuts) times")
                .font(.system(size: 12))
                .foregroundStyle(Theme.textTertiary)
        }
        .lineLimit(1)
    }

    private static func dollars(_ value: Decimal) -> String {
        value.formatted(.number.precision(.fractionLength(2)).locale(Locale(identifier: "en_US")))
    }

    private static var daysInMonth: Int { Calendar.current.range(of: .day, in: .month, for: .now)?.count ?? 31 }
}

/// The user's fliq name, big, with a way to share it.
struct GetPaidCard: View {
    let name: String

    var body: some View {
        HStack(alignment: .center, spacing: 16) {
            VStack(alignment: .leading, spacing: 6) {
                Text("Get paid by name").font(.system(size: 13)).foregroundStyle(Theme.textSecondary)
                Text(FliqName.display(name))
                    .font(.system(size: 28, weight: .bold, design: .rounded))
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                Text("Anyone on fliq pays you in seconds, no fee.")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.textSecondary)
                    .lineLimit(2)
            }
            Spacer(minLength: 0)
            Icon("qrcode", size: 44)
                .foregroundStyle(Theme.textPrimary)
                .frame(width: 96, height: 96)
                .fliqGlass(RoundedRectangle(cornerRadius: 22))
        }
        .modifier(HomeCardStyle(tint: Color(hex: 0x7158FF), strength: 0.45))
    }
}

/// Sending to any Nigerian bank at the live naira rate: paste the account number in Send and the bank is found.
struct CashOutCard: View {
    let rate: Rate?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 8) {
                NigeriaFlag(size: 22)
                Text(rate.map { "$1 = " + Money.rate($0.rate, $0.currency) } ?? "Live naira rate")
                    .font(.system(size: 15, weight: .semibold))
                    .monospacedDigit()
                    .padding(.horizontal, 10)
                    .frame(height: 30)
                    .background(Color.black.opacity(0.25), in: Capsule())
            }
            Spacer(minLength: 8)
            Text("Send to any Nigerian bank")
                .font(.system(size: 22, weight: .bold))
            HStack {
                Text("Just paste the account number.")
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.textSecondary)
                Spacer()
                LogoStack(images: ["Bank-opay", "Bank-gtbank", "Bank-access-bank"])
            }
            .padding(.top, 8)
        }
        .modifier(HomeCardStyle(tint: Theme.confirmed, strength: 0.4))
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
        if index >= days.count { return Color.white.opacity(0.07) }
        if muted { return Color.white.opacity(0.16) }
        return index == days.count - 1 ? Theme.textPrimary : Color.white.opacity(0.26)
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

extension View {
    func homeCard(tint: Color, strength: Double = 0.28) -> some View {
        modifier(HomeCardStyle(tint: tint, strength: strength))
    }
}

private struct HomeCardStyle: ViewModifier {
    var tint: Color
    var strength: Double = 0.28

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: 26, style: .continuous)
        return content
            .foregroundStyle(Theme.textPrimary)
            .padding(18)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            .background {
                shape.fill(Theme.surface)
                    .overlay(RadialGradient(colors: [tint.opacity(strength), .clear], center: .topTrailing, startRadius: 0, endRadius: 260).clipShape(shape))
            }
            .overlay(shape.strokeBorder(Color.white.opacity(0.06)))
    }
}

/// Earn on Home: before anything is in, the best rate on offer; after, what is earning and at what rate.
struct EarnCard: View {
    let overview: EarnOverview
    @AppStorage("home.hidesBalance") private var hidesBalance = false

    var body: some View {
        HStack(alignment: .center, spacing: 16) {
            VStack(alignment: .leading, spacing: 6) {
                if overview.hasMoney {
                    Text("Earning \(EarnRate.percent(overview.apy)) a year")
                        .font(.system(size: 13)).foregroundStyle(Theme.textSecondary)
                    DimmedCents(text: hidesBalance ? HomeView.hiddenAmount : Money.dollars(overview.balance), size: 34)
                    Text(hidesBalance ? "In Earn" : "+$\(Money.dollars(TokenAmount(decimalString: overview.earnedUsd) ?? .zero)) so far")
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(Theme.confirmed)
                } else {
                    Text("Earn").font(.system(size: 13)).foregroundStyle(Theme.textSecondary)
                    Text("Up to \(EarnRate.percent(overview.bestApy ?? "0")) a year")
                        .font(.system(size: 26, weight: .bold, design: .rounded))
                        .lineLimit(1)
                        .minimumScaleFactor(0.6)
                    Text("Put your dollars to work. Take them out anytime.")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.textSecondary)
                        .lineLimit(2)
                }
            }
            Spacer(minLength: 0)
            HStack(spacing: -14) {
                ForEach(overview.products.prefix(2)) { product in
                    EarnProductLogo(id: product.id, size: 52)
                        .overlay(Circle().strokeBorder(Color(hex: 0x161616), lineWidth: 3).opacity(product.id == "jupiter" ? 1 : 0))
                }
            }
        }
        .modifier(HomeCardStyle(tint: Color(hex: 0x1FA463), strength: 0.45))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("home.earn")
    }
}
