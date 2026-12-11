import SwiftUI

/// The dollar app's home: one balance, three actions, recent activity. Shown instead of `RootView`'s tabs when
/// `FliqDollarApp` is on.
struct DollarRootView: View {
    @Environment(AppEnvironment.self) private var environment
    let model: DollarModel
    @State private var sheet: DollarSheet?
    @State private var hidden = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    balanceCard
                    actions
                    recent
                }
                .padding(.top, 8)
            }
            .refreshable { await model.refresh() }
            .fliqScreen()
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    NavigationLink { SettingsView() } label: { Icon("person.crop.circle") }
                        .accessibilityLabel("Settings")
                }
            }
        }
        .task { await model.refresh() }
        .sheet(item: $sheet, onDismiss: { Task { await model.refresh() } }) { sheet in
            NavigationStack {
                switch sheet {
                case .add: DollarAddView(api: model.api)
                case .send: DollarSendView(model: model, mode: .person, banks: environment.accounts.saved)
                case .cashOut: DollarSendView(model: model, mode: .bank, banks: environment.accounts.saved)
                }
            }
            .presentationDragIndicator(.visible)
            .presentationCornerRadius(32)
            .presentationBackground(Color(hex: 0x161616))
        }
    }

    private var balanceCard: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Your balance").foregroundStyle(Theme.textSecondary)
                Spacer()
                Button { hidden.toggle() } label: { Icon(hidden ? "eye.slash" : "eye", size: 18) }
                    .foregroundStyle(Theme.textSecondary)
                    .accessibilityLabel(hidden ? "Show balance" : "Hide balance")
            }
            .font(.system(size: 15))
            if hidden {
                Text("Hidden").font(Theme.hero(48)).foregroundStyle(Theme.textPrimary)
            } else {
                HeroAmount(symbol: "$", value: String(DollarWords.dollars(model.available.decimalString).dropFirst()))
            }
            if let about = model.aboutNaira, !hidden {
                Text(about).font(.system(size: 15)).foregroundStyle(Theme.textMuted)
            }
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 20))
    }

    private var actions: some View {
        HStack(spacing: 10) {
            action("Add money", icon: "plus", .add)
            action("Send", icon: "paperplane", .send)
            action("Cash out", icon: "building.columns", .cashOut)
        }
    }

    private func action(_ title: String, icon: String, _ target: DollarSheet) -> some View {
        Button { sheet = target } label: {
            VStack(spacing: 8) {
                Icon(icon, size: 22)
                Text(title).font(.system(size: 14, weight: .medium))
            }
            .frame(maxWidth: .infinity, minHeight: 76)
        }
        .buttonStyle(PrimaryButtonStyle())
    }

    private var recent: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Recent").font(.system(size: 17, weight: .semibold))
                Spacer()
                NavigationLink("See all") { DollarActivityView(model: model) }
                    .font(.system(size: 15))
                    .foregroundStyle(Theme.textSecondary)
            }
            if model.activity.isEmpty {
                Text("Money you add, send or cash out shows here.")
                    .font(.system(size: 15))
                    .foregroundStyle(Theme.textMuted)
            } else {
                DollarActivityList(items: Array(model.activity.prefix(5)))
            }
        }
    }
}

enum DollarSheet: Identifiable {
    case add, send, cashOut

    var id: Self { self }
}
