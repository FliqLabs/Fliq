import SwiftUI

/// What an amount would grow to at today's rate: an amount to step through, a period, the projected balance and
/// a bar for each month on the way. It is arithmetic on the rate shown, nothing is promised.
struct EarnSimulator: View {
    let apy: Double
    @State private var step = 2
    @State private var period = Period.year
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    static let amounts: [Double] = [50, 100, 200, 500, 1_000, 2_000, 5_000, 10_000, 20_000, 50_000]

    enum Period: Int, CaseIterable, Identifiable {
        case month = 1, quarter = 3, year = 12, twoYears = 24
        var id: Int { rawValue }
        var label: String {
            switch self {
            case .month: "1m"
            case .quarter: "3m"
            case .year: "1y"
            case .twoYears: "2y"
            }
        }
    }

    var amount: Double { Self.amounts[step] }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text("Simulate earnings").font(.system(size: 16, weight: .semibold)).foregroundStyle(Theme.textPrimary)
                Spacer()
                stepper
            }
            .padding(.horizontal, 18)
            .padding(.top, 16)
            .padding(.bottom, 14)
            Rectangle().fill(Theme.hairline).frame(height: 0.5)
            VStack(alignment: .leading, spacing: 4) {
                Text("Your projected balance").font(.system(size: 14)).foregroundStyle(Theme.textSecondary)
                Text("$" + Money.grouped(projected, decimals: 2))
                    .font(.system(size: 30, weight: .semibold))
                    .tracking(-0.8)
                    .monospacedDigit()
                    .foregroundStyle(Theme.textPrimary)
                    .contentTransition(.numericText(value: projected))
                    .accessibilityIdentifier("earn.simulated")
                Text("+$\(Money.grouped(projected - amount, decimals: 2)) by \(endLabel)")
                    .font(.system(size: 13, weight: .medium))
                    .monospacedDigit()
                    .foregroundStyle(Theme.confirmed)
                    .contentTransition(.numericText(value: projected))
            }
            .padding(.horizontal, 18)
            .padding(.top, 18)
            bars
                .frame(height: 96)
                .padding(.horizontal, 18)
                .padding(.top, 18)
            periods
                .padding(.horizontal, 18)
                .padding(.top, 14)
                .padding(.bottom, 16)
        }
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
        .animation(reduceMotion ? nil : .snappy(duration: 0.3), value: step)
        .animation(reduceMotion ? nil : .snappy(duration: 0.3), value: period)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("earn.simulator")
    }

    private var stepper: some View {
        HStack(spacing: 10) {
            round("minus", enabled: step > 0) { step -= 1 }.accessibilityLabel("Less")
            Text("$" + Money.grouped(Int(amount)))
                .font(.system(size: 16, weight: .semibold))
                .monospacedDigit()
                .foregroundStyle(Theme.textPrimary)
                .frame(minWidth: 72)
                .contentTransition(.numericText(value: amount))
            round("plus", enabled: step < Self.amounts.count - 1) { step += 1 }.accessibilityLabel("More")
        }
    }

    private func round(_ symbol: String, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Icon(symbol, size: 14)
                .foregroundStyle(enabled ? Theme.textPrimary : Theme.textDisabled)
                .frame(width: 32, height: 32)
                .background(Theme.surfaceRaised, in: Circle())
        }
        .buttonStyle(.pressable(scale: 0.9))
        .disabled(!enabled)
    }

    private var periods: some View {
        HStack(spacing: 6) {
            ForEach(Period.allCases) { option in
                Button { period = option } label: {
                    Text(option.label)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(option == period ? Theme.onInverse : Theme.textSecondary)
                        .frame(maxWidth: .infinity, minHeight: 32)
                        .background(option == period ? Theme.inverse : Theme.surfaceRaised, in: Capsule())
                }
                .buttonStyle(.pressable(scale: 0.96))
                .accessibilityIdentifier("earn.period.\(option.label)")
            }
        }
    }

    /// One bar per month, or per week inside a month, rising from the amount put in to the projected balance.
    private var bars: some View {
        let points = Self.path(amount: amount, apy: apy, months: period.rawValue)
        let gain = max(points.last.map { $0 - amount } ?? 0, 0.000_001)
        return HStack(alignment: .bottom, spacing: 4) {
            ForEach(Array(points.enumerated()), id: \.offset) { index, value in
                let height = 0.18 + 0.82 * (value - amount) / gain
                RoundedRectangle(cornerRadius: 3, style: .continuous)
                    .fill(index == points.count - 1 ? Theme.confirmed : Theme.confirmed.opacity(0.35 + 0.45 * height))
                    .frame(maxWidth: .infinity)
                    .frame(height: max(6, 96 * height))
            }
        }
        .accessibilityHidden(true)
    }

    private var projected: Double { Self.grow(amount, apy: apy, months: period.rawValue) }

    private var endLabel: String {
        let end = Calendar.current.date(byAdding: .month, value: period.rawValue, to: .now) ?? .now
        return end.formatted(.dateTime.month(.abbreviated).year())
    }

    /// Compound growth at the yearly rate for a number of months.
    static func grow(_ amount: Double, apy: Double, months: Int) -> Double {
        amount * pow(1 + apy, Double(months) / 12)
    }

    /// The balance at each step along the way: four weekly points inside a month, otherwise one a month, up to 12.
    static func path(amount: Double, apy: Double, months: Int) -> [Double] {
        if months <= 1 { return (1...4).map { amount * pow(1 + apy, Double($0) / 52) } }
        let count = min(12, months)
        return (1...count).map { grow(amount, apy: apy, months: months * $0 / count) }
    }
}
