import SwiftUI

/// Between the buttons and Recent: this month with a day-by-day chart, then getting paid by name and cashing out at
/// the live rate. The month's numbers hide and show with the balance.
struct HomeCards: View {
    let history: [ActivityItem]
    let rate: Rate?
    let onCashOut: () -> Void
    @Environment(AppEnvironment.self) private var environment
    @State private var page = 0

    enum Page: Int, CaseIterable { case month, getPaid, cashOut }

    static let height: CGFloat = 184
    static let dwell: Duration = .seconds(5)

    private var pages: [Page] {
        Page.allCases.filter { $0 != .getPaid || environment.profile.name != nil }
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
    }

    @ViewBuilder
    private func card(_ page: Page) -> some View {
        switch page {
        case .month: MonthCard(history: history)
        case .getPaid: if let name = environment.profile.name { GetPaidCard(name: name) }
        case .cashOut: CashOutCard(rate: rate, onCashOut: onCashOut)
        }
    }
}

/// This month so far: dollars in and out, naira cashed out, and a bar per day. Hidden with the balance.
struct MonthCard: View {
    let history: [ActivityItem]
    @AppStorage("home.hidesBalance") private var hidesBalance = false

    var body: some View {
        let summary = MonthSummary(history: history)
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline) {
                Wordmark(size: 21)
                Spacer()
                Text("\(Date.now.formatted(.dateTime.month(.wide))) so far")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.textTertiary)
            }
            Spacer(minLength: 10)
            HStack(alignment: .center, spacing: 16) {
                VStack(alignment: .leading, spacing: 8) {
                    flow("In", "+$" + Self.dollars(summary.moneyIn), dot: Theme.confirmed)
                    flow("Out", "-$" + Self.dollars(summary.moneyOut), dot: Theme.textPrimary)
                }
                .layoutPriority(1)
                MonthBars(days: summary.days, total: Self.daysInMonth, muted: hidesBalance)
                    .frame(height: 70)
            }
            Text(hidesBalance ? "Cashed out \(HomeView.hiddenAmount)" : cashedOut(summary))
                .font(.system(size: 12))
                .foregroundStyle(Theme.textTertiary)
                .lineLimit(1)
                .padding(.top, 10)
        }
        .modifier(HomeCardStyle(tint: Color(hex: 0x5A50FF)))
        .animation(.snappy(duration: 0.25), value: hidesBalance)
        .accessibilityElement(children: .combine)
    }

    private func flow(_ label: String, _ value: String, dot: Color) -> some View {
        HStack(spacing: 8) {
            Circle().fill(dot).frame(width: 7, height: 7)
            Text(label).font(.system(size: 13)).foregroundStyle(Theme.textSecondary).frame(width: 28, alignment: .leading)
            Text(hidesBalance ? HomeView.hiddenAmount : value)
                .font(.system(size: 21, weight: .semibold))
                .monospacedDigit()
                .lineLimit(1)
                .minimumScaleFactor(0.7)
                .contentTransition(.numericText())
        }
    }

    private func cashedOut(_ summary: MonthSummary) -> String {
        guard summary.cashOuts > 0 else { return "No cash-outs yet" }
        let times = summary.cashOuts == 1 ? "1 time" : "\(summary.cashOuts) times"
        return "Cashed out \(Money.local(summary.cashedOutNaira, .ngn)) · \(times)"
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
                Text("Paid in seconds, no fee.")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.textSecondary)
                    .lineLimit(2)
                ShareLink(item: "Pay me on fliq: \(FliqName.display(name))") { HomeCardPill(title: "Share", icon: "square.and.arrow.up") }
                    .padding(.top, 4)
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

/// Cashing out at the live naira rate, to any Nigerian bank.
struct CashOutCard: View {
    let rate: Rate?
    let onCashOut: () -> Void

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
            Text("Cash out to any Nigerian bank")
                .font(.system(size: 22, weight: .bold))
            HStack {
                LogoStack(images: ["Bank-opay", "Bank-gtbank", "Bank-access-bank"])
                Spacer()
                Button(action: onCashOut) { HomeCardPill(title: "Cash out", icon: "arrow.up.right") }
                    .buttonStyle(.pressable)
            }
            .padding(.top, 10)
        }
        .modifier(HomeCardStyle(tint: Theme.confirmed, strength: 0.4))
    }
}

private struct HomeCardPill: View {
    let title: String
    let icon: String

    var body: some View {
        HStack(spacing: 6) {
            Text(title)
            Icon(icon, size: 13)
        }
        .font(.system(size: 14, weight: .semibold))
        .foregroundStyle(.black)
        .padding(.horizontal, 14)
        .frame(height: 34)
        .background(.white, in: Capsule())
    }
}

/// One thin bar per day of the month: money in rises green above the line, money out drops below it. A quiet day,
/// or one still to come, is a dot on the line.
private struct MonthBars: View {
    let days: [MonthSummary.Day]
    let total: Int
    let muted: Bool

    var body: some View {
        GeometryReader { proxy in
            let peak = days.map { max($0.moneyIn, $0.moneyOut) }.max() ?? 0
            let half = (proxy.size.height - 2) / 2
            let gap: CGFloat = 2
            let count = max(total, days.count, 1)
            let width = max(2, (proxy.size.width - gap * CGFloat(count - 1)) / CGFloat(count))
            HStack(alignment: .center, spacing: gap) {
                ForEach(0..<count, id: \.self) { index in
                    if index < days.count, days[index].moneyIn > 0 || days[index].moneyOut > 0 {
                        VStack(spacing: 2) {
                            bar(days[index].moneyIn, peak: peak, half: half, width: width, color: Theme.confirmed, edge: .bottom)
                            bar(days[index].moneyOut, peak: peak, half: half, width: width, color: Theme.textPrimary.opacity(0.85), edge: .top)
                        }
                    } else {
                        Circle()
                            .fill(index < days.count ? Theme.textTertiary : Theme.hairline)
                            .frame(width: min(width, 3), height: min(width, 3))
                            .frame(width: width)
                    }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .accessibilityHidden(true)
    }

    private func bar(_ value: Decimal, peak: Decimal, half: CGFloat, width: CGFloat, color: Color, edge: Alignment) -> some View {
        let share = peak > 0 ? CGFloat(truncating: (value / peak) as NSDecimalNumber) : 0
        return RoundedRectangle(cornerRadius: width / 2)
            .fill(muted ? Theme.textTertiary : color)
            .frame(width: width, height: value > 0 ? max(width, half * share) : 0)
            .frame(height: half, alignment: edge)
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
