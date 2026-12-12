import SwiftUI

/// Under Add money and Send: the people paid before, newest first. A tap opens the payment with them filled in.
struct HomePeopleRow: View {
    let onPay: (RecentRecipient) -> Void
    let onNew: () -> Void
    @Environment(AppEnvironment.self) private var environment
    @State private var people: [RecentPerson] = []

    static let shown = 10

    var body: some View {
        ScrollView(.horizontal) {
            HStack(alignment: .top, spacing: 14) {
                newChip
                ForEach(recipients.prefix(Self.shown)) { recipient in
                    Button { onPay(recipient) } label: {
                        chip(recipient.firstName) {
                            PersonAvatar(name: recipient.name, photoURL: recipient.photoURL, size: 56)
                        }
                    }
                    .buttonStyle(.pressable(scale: 0.92))
                    .accessibilityLabel(recipient.accessibilityLabel)
                }
            }
            .padding(.horizontal, 20)
        }
        .scrollIndicators(.hidden)
        .swipeOwnScroll()
        .task {
            if let loaded = try? await environment.api.recentPeople().items { people = loaded }
        }
    }

    private var recipients: [RecentRecipient] {
        let payments = RecentRecipients.payments(entries: environment.activity.entries, history: environment.activity.history)
        return RecentRecipients.merge(accounts: environment.accounts.saved, people: people, payments: payments, wallets: environment.wallets.saved)
    }

    private var newChip: some View {
        Button(action: onNew) {
            chip("New") {
                Icon("plus", size: 22)
                    .foregroundStyle(Theme.textSecondary)
                    .frame(width: 56, height: 56)
                    .overlay(Circle().strokeBorder(Theme.hairline, style: StrokeStyle(lineWidth: 1.5, dash: [4, 4])))
            }
        }
        .buttonStyle(.pressable(scale: 0.92))
        .accessibilityLabel("Pay someone new")
        .accessibilityIdentifier("home.people.new")
    }

    private func chip<Avatar: View>(_ name: String, @ViewBuilder avatar: () -> Avatar) -> some View {
        VStack(spacing: 8) {
            avatar()
            Text(name)
                .font(.system(size: 13))
                .foregroundStyle(Theme.textSecondary)
                .lineLimit(1)
        }
        .frame(width: 64)
        .contentShape(Rectangle())
    }
}
