import SwiftUI

/// Between the people row and Recent: this month in numbers, then a nudge to get paid and one to cash out. The month's
/// numbers hide and show with the balance.
struct HomeCards: View {
    let history: [ActivityItem]
    let onCashOut: () -> Void
    @Environment(AppEnvironment.self) private var environment
    @AppStorage("home.hidesBalance") private var hidesBalance = false
    @State private var page = 0

    private enum Page: Int, CaseIterable { case month, getPaid, cashOut }

    private var pages: [Page] {
        Page.allCases.filter { $0 != .getPaid || environment.profile.name != nil }
    }

    var body: some View {
        VStack(spacing: 10) {
            TabView(selection: $page) {
                ForEach(pages, id: \.rawValue) { card($0).tag($0.rawValue).padding(.horizontal, 16) }
            }
            .tabViewStyle(.page(indexDisplayMode: .never))
            .frame(height: 112)
            .swipeOwnScroll()
            HStack(spacing: 6) {
                ForEach(pages, id: \.rawValue) { item in
                    Circle()
                        .fill(item.rawValue == page ? Theme.textPrimary : Theme.textTertiary)
                        .frame(width: 6, height: 6)
                }
            }
            .accessibilityHidden(true)
        }
    }

    @ViewBuilder
    private func card(_ page: Page) -> some View {
        switch page {
        case .month: month
        case .getPaid: nudge(title: "Share your fliq name", detail: "Anyone on fliq pays you in seconds, with no fee.") { shareName }
        case .cashOut: nudge(title: "Cash out to any bank", detail: "Bank or mobile money, straight from your balance.") { cashOut }
        }
    }

    private var month: some View {
        let summary = MonthSummary(history: history)
        return VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text(Date.now.formatted(.dateTime.month(.wide)))
                    .font(.system(size: 15, weight: .semibold))
                Spacer()
                Text("This month").font(.system(size: 13)).foregroundStyle(Theme.textTertiary)
            }
            HStack(alignment: .top) {
                stat("In", "+$" + Self.dollars(summary.moneyIn))
                stat("Out", "-$" + Self.dollars(summary.moneyOut))
                stat("Cashed out", Money.local(summary.cashedOutNaira, .ngn), detail: summary.cashOuts == 1 ? "1 time" : "\(summary.cashOuts) times")
            }
        }
        .modifier(HomeCardStyle())
        .animation(.snappy(duration: 0.25), value: hidesBalance)
        .accessibilityElement(children: .combine)
    }

    private func stat(_ label: String, _ value: String, detail: String? = nil) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(label).font(.system(size: 13)).foregroundStyle(Theme.textSecondary)
            Text(hidesBalance ? HomeView.hiddenAmount : value)
                .font(.system(size: 17, weight: .medium))
                .monospacedDigit()
                .lineLimit(1)
                .minimumScaleFactor(0.7)
                .contentTransition(.numericText())
            if let detail, !hidesBalance {
                Text(detail).font(.system(size: 12)).foregroundStyle(Theme.textTertiary)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func nudge<Action: View>(title: String, detail: String, @ViewBuilder action: () -> Action) -> some View {
        HStack(spacing: 14) {
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(.system(size: 17, weight: .semibold))
                Text(detail).font(.system(size: 14)).foregroundStyle(Theme.textSecondary).lineLimit(2)
            }
            Spacer(minLength: 8)
            action()
        }
        .modifier(HomeCardStyle())
    }

    @ViewBuilder private var shareName: some View {
        if let name = environment.profile.name {
            ShareLink(item: "Pay me on fliq: \(FliqName.display(name))") { pill("Share") }
        }
    }

    private var cashOut: some View {
        Button(action: onCashOut) { pill("Send") }.buttonStyle(.pressable)
    }

    private func pill(_ title: String) -> some View {
        Text(title)
            .font(.system(size: 15, weight: .semibold))
            .foregroundStyle(.black)
            .padding(.horizontal, 16)
            .frame(height: 36)
            .background(.white, in: Capsule())
    }

    private static func dollars(_ value: Decimal) -> String {
        value.formatted(.number.precision(.fractionLength(2)).locale(Locale(identifier: "en_US")))
    }
}

private struct HomeCardStyle: ViewModifier {
    func body(content: Content) -> some View {
        content
            .foregroundStyle(Theme.textPrimary)
            .padding(18)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
    }
}
