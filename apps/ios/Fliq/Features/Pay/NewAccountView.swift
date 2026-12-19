import SwiftUI

struct NewAccountView: View {
    @Bindable var flow: PayFlow
    @Environment(AppEnvironment.self) private var environment

    var body: some View {
        VStack(spacing: 0) {
            CountryChips(selected: flow.recipient.country) { country in
                Task { await flow.recipient.choose(country) }
            }
            .padding(.top, 28)

            BankAccountFields(entry: flow.recipient)
                .padding(.top, 28)

            Toggle("Save this account", isOn: $flow.saveAccount)
                .tint(Theme.confirmed)
                .font(.system(size: 17))
                .padding(.horizontal, 16)
                .frame(height: 64)
                .background(Theme.field, in: RoundedRectangle(cornerRadius: 14))
                .padding(.top, 36)

            Spacer()

            Button("Continue") { environment.router.push(.payAmount) }
                .buttonStyle(PrimaryButtonStyle())
                .disabled(flow.verified == nil)
                .padding(.bottom, 12)
        }
        .fliqScreen("New account")
    }
}

struct CountryChips: View {
    let selected: Country
    let onSelect: (Country) -> Void

    /// Scrolls sideways so every name shows in full, and the chosen one slides into view.
    var body: some View {
        ScrollViewReader { reader in
            ScrollView(.horizontal) {
                HStack(spacing: 8) {
                    ForEach(Country.payable, id: \.self) { country in
                        Button { onSelect(country) } label: {
                            HStack(spacing: 8) {
                                CountryFlag(country: country, size: 24)
                                Text(country.name).fixedSize()
                            }
                            .foregroundStyle(country == selected ? Theme.onInverse : Theme.textPrimary)
                            .padding(.leading, 8)
                            .padding(.trailing, 16)
                            .frame(height: 42)
                            .background { if country == selected { Capsule().fill(Theme.inverse) } }
                            .fliqGlass(Capsule(), interactive: true)
                        }
                        .buttonStyle(.pressable(scale: 0.95))
                        .id(country)
                        .accessibilityAddTraits(country == selected ? .isSelected : [])
                    }
                }
                .padding(.horizontal, 16)
            }
            .scrollIndicators(.hidden)
            .padding(.horizontal, -16)
            .font(.system(size: 16, weight: .medium))
            .animation(.snappy(duration: 0.25), value: selected)
            .onChange(of: selected) { _, now in withAnimation(.snappy) { reader.scrollTo(now, anchor: .center) } }
        }
    }
}

#Preview {
    NavigationStack {
        NewAccountView(flow: PayFlow(api: FixtureClient()))
    }
    .environment(AppEnvironment.preview)
}
