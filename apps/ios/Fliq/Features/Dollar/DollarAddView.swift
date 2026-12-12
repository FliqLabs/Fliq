import SwiftUI

/// Add money: pick how. A bank transfer continues in the shared naira top-up.
struct DollarAddView: View {
    let api: any DollarAPI
    let nairaPerDollar: Double?
    @Environment(\.dismiss) private var dismiss
    @State private var topUp: NairaTopUpModel?

    var body: some View {
        VStack(spacing: 20) {
            if let topUp { NairaTopUpView(model: topUp) { dismiss() } } else { choices }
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
                Button { topUp = NairaTopUpModel(api: api) } label: {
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
}
