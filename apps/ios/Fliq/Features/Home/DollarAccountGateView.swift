import SwiftUI

/// Shown over everything until an account on the NEAR vault has its dollar account. It cannot be dismissed: the
/// cover closes on its own once the rail check comes back as dollar.
struct DollarAccountGateView: View {
    @Environment(AppEnvironment.self) private var environment

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("One step before you start")
                .font(.system(size: 15))
                .foregroundStyle(Theme.textSecondary)
                .padding(.top, 24)
            Text("Set up your dollar account")
                .font(.system(size: 32, weight: .regular))
                .tracking(-0.8)
                .padding(.top, 6)
            Text("fliq now keeps your money in a dollar account that only you control. It takes a moment and one Face ID.")
                .font(.system(size: 15))
                .foregroundStyle(Theme.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.top, 10)
            Spacer(minLength: 0)
            MoveDollarsSheet(balance: environment.vault.balance)
                .fliqGlass(RoundedRectangle(cornerRadius: 28))
            Spacer(minLength: 0)
        }
        .fliqScreen()
        .interactiveDismissDisabled()
        .accessibilityIdentifier("dollar.gate")
    }
}
