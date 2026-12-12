import SwiftUI

/// Add money: pick how, then for a bank transfer a naira amount and the account details to pay.
struct DollarAddView: View {
    static let maxNaira = 50_000

    let api: any DollarAPI
    let nairaPerDollar: Double?
    @Environment(\.dismiss) private var dismiss
    @State private var byBank = false
    @State private var text = ""
    @State private var topUp: BankTopUp?
    @State private var problem: String?
    @State private var working = false

    private var naira: Int? { Int(text).flatMap { (1...Self.maxNaira).contains($0) ? $0 : nil } }

    var body: some View {
        VStack(spacing: 20) {
            if let topUp { details(topUp) } else if byBank { amount } else { choices }
        }
        .fliqScreen("Add money")
        .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
    }

    private var choices: some View {
        VStack(spacing: 16) {
            Text("It shows up in your balance as dollars.")
                .font(.system(size: 15))
                .foregroundStyle(Theme.textSecondary)
                .padding(.top, 16)
            VStack(spacing: 0) {
                Button { byBank = true } label: {
                    choice("From my bank", detail: "Most people use this. About a minute.", icon: "building.columns") {
                        if let nairaPerDollar {
                            VStack(alignment: .trailing, spacing: 2) {
                                Text(Money.local(Int(nairaPerDollar.rounded()), .ngn)).font(.system(size: 14, weight: .medium)).monospacedDigit()
                                Text("per $1").font(.system(size: 12)).foregroundStyle(Theme.textMuted)
                            }
                        }
                    }
                }
                Rectangle().fill(Theme.hairline).frame(height: 1).padding(.leading, 72)
                choice("Ask someone to pay me", detail: "Coming soon", icon: "person.badge.plus") { EmptyView() }
                    .opacity(0.5)
                Rectangle().fill(Theme.hairline).frame(height: 1).padding(.leading, 72)
                choice("From another app", detail: "Coming soon", icon: "arrow.down.circle") { EmptyView() }
                    .opacity(0.5)
            }
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 16))
            Spacer()
        }
    }

    private func choice<Trailing: View>(_ title: String, detail: String, icon: String, @ViewBuilder trailing: () -> Trailing) -> some View {
        HStack(spacing: 14) {
            Icon(icon, size: 22)
                .foregroundStyle(Theme.textPrimary)
                .frame(width: 44, height: 44)
                .background(Theme.surfaceRaised, in: RoundedRectangle(cornerRadius: 12))
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.system(size: 16, weight: .medium)).foregroundStyle(Theme.textPrimary)
                Text(detail).font(.system(size: 13)).foregroundStyle(Theme.textMuted)
            }
            Spacer()
            trailing()
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 14)
        .contentShape(Rectangle())
    }

    private var amount: some View {
        VStack(spacing: 16) {
            Text("How much naira are you adding?")
                .font(.system(size: 15))
                .foregroundStyle(Theme.textSecondary)
                .padding(.top, 24)
            HeroAmount(symbol: "₦", value: text.isEmpty ? "0" : Money.grouped(Int(text) ?? 0))
            Text("Up to ₦50,000 at a time").font(.system(size: 13)).foregroundStyle(Theme.textMuted)
            if let problem { Text(problem).font(.system(size: 14)).foregroundStyle(Theme.warning) }
            Spacer()
            AmountKeypad(text: text) { typed in
                let digits = String(typed.filter(\.isNumber).drop { $0 == "0" })
                text = digits.count <= 6 ? digits : text
                return text
            }
            Button("Show bank details") { Task { await start() } }
                .buttonStyle(PrimaryButtonStyle(filled: true))
                .disabled(naira == nil || working)
        }
    }

    private func details(_ topUp: BankTopUp) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Send exactly \(Money.local(Int(topUp.naira) ?? 0, .ngn)) to this account")
                .font(.system(size: 17, weight: .semibold))
                .padding(.top, 24)
            DetailCard {
                DetailRow("Bank", topUp.bankName)
                DetailRow("Account number", topUp.accountNumber)
                DetailRow("Account name", topUp.accountName)
                DetailRow("Pay by", topUp.payBy.formatted(date: .omitted, time: .shortened), isLast: true)
            }
            Button("Copy account number") { UIPasteboard.general.string = topUp.accountNumber }
                .buttonStyle(PrimaryButtonStyle())
            Text("Your dollars show in your balance as soon as the transfer arrives.")
                .font(.system(size: 14))
                .foregroundStyle(Theme.textMuted)
            Spacer()
            Button("Done") { dismiss() }.buttonStyle(PrimaryButtonStyle(filled: true))
        }
    }

    private func start() async {
        guard let naira else { return }
        working = true
        defer { working = false }
        do {
            topUp = try await api.bankTopUp(naira: naira)
            problem = nil
        } catch {
            problem = "We couldn't get bank details just now. Try again."
        }
    }
}
