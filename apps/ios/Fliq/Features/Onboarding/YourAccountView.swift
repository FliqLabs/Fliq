import SwiftUI

struct YourAccountView: View {
    let entry: AccountEntry
    let onDone: () -> Void

    /// The form scrolls and the buttons stay pinned, so the keyboard never squeezes the title into "Where should your…".
    var body: some View {
        ScrollView {
            VStack(spacing: 0) {
                VStack(spacing: 12) {
                    Text("Where should your\nmoney land?")
                        .font(.system(size: 32, weight: .bold))
                        .tracking(-1)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                    Text("Add your own account once.\nCashing out becomes one tap.")
                        .font(.system(size: 15))
                        .foregroundStyle(Theme.textSecondary)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(.top, 40)

                VStack(alignment: .leading, spacing: 0) {
                    CountryChips(selected: entry.country) { country in
                        Task { await entry.choose(country) }
                    }
                    FindAccountFields(
                        entry: entry, country: entry.country, method: SendMethodView.methods(for: entry.country)[0], autoFocus: false
                    )
                    .id(entry.country)
                }
                .padding(.top, 32)
            }
        }
        .scrollIndicators(.hidden)
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .bottom) {
            VStack(spacing: 0) {
                Button("Continue", action: onDone)
                    .buttonStyle(PrimaryButtonStyle())
                    .disabled(entry.verified == nil)
                Button("Not now", action: onDone)
                    .font(.system(size: 15))
                    .foregroundStyle(Theme.textSecondary)
                    .frame(height: 40)
                    .padding(.top, 14)
                    .padding(.bottom, 8)
            }
            .background(Theme.ground)
        }
        .fliqScreen()
    }
}
