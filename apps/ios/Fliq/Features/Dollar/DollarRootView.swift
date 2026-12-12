import SwiftUI

/// The dollar app's home: one balance, Add money and Send, the people paid before, recent activity. Shown instead of
/// `RootView`'s tabs when `FliqDollarApp` is on.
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
                    people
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
                case .add: DollarAddView(api: model.api, nairaPerDollar: model.nairaPerDollar)
                case .send: DollarPickView(model: model, banks: environment.accounts.saved)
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
            Button { sheet = .add } label: { IconLabel("Add money", icon: "plus") }
                .buttonStyle(PrimaryButtonStyle(filled: true))
            Button { sheet = .send } label: { IconLabel("Send", icon: "paperplane") }
                .buttonStyle(PrimaryButtonStyle())
        }
    }

    @ViewBuilder private var people: some View {
        let banks = environment.accounts.saved
        let recent = DollarPeople.recent(model.activity, banks: banks)
        if !recent.isEmpty {
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    Text("People").font(.system(size: 17, weight: .semibold))
                    Spacer()
                    Text("Tap to pay again").font(.system(size: 13)).foregroundStyle(Theme.textMuted)
                }
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(alignment: .top, spacing: 16) {
                        ForEach(recent) { person in
                            NavigationLink { DollarThreadView(model: model, person: person, banks: banks) } label: {
                                personChip(person.name) { PersonAvatar(name: person.name, size: 56) }
                            }
                            .buttonStyle(.pressable)
                        }
                        Button { sheet = .send } label: {
                            personChip("New") {
                                Icon("plus", size: 22)
                                    .foregroundStyle(Theme.textSecondary)
                                    .frame(width: 56, height: 56)
                                    .overlay(Circle().strokeBorder(Theme.hairline, style: StrokeStyle(lineWidth: 1.5, dash: [4, 4])))
                            }
                        }
                        .buttonStyle(.pressable)
                    }
                }
            }
        }
    }

    private func personChip<Avatar: View>(_ name: String, @ViewBuilder avatar: () -> Avatar) -> some View {
        VStack(spacing: 6) {
            avatar()
            Text(name).font(.system(size: 12)).foregroundStyle(Theme.textPrimary).lineLimit(1)
        }
        .frame(width: 64)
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
    case add, send

    var id: Self { self }
}
