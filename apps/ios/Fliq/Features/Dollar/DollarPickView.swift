import SwiftUI

/// The Send sheet: find a person, pick someone paid before, or pay a saved bank account.
struct DollarPickView: View {
    let model: DollarModel
    let banks: [VerifiedAccount]
    @Environment(\.dismiss) private var dismiss
    @State private var search = ""

    private var people: [DollarPerson] {
        let everyone = DollarPeople.recent(model.activity, banks: banks)
        let query = search.trimmingCharacters(in: .whitespaces).trimmingCharacters(in: CharacterSet(charactersIn: "@")).lowercased()
        guard !query.isEmpty else { return everyone }
        return everyone.filter { $0.name.lowercased().contains(query) || $0.detail.lowercased().contains(query) }
    }

    private var typed: DollarPerson? {
        guard let person = DollarPerson.handle(search), !people.contains(where: { $0.id == person.id }) else { return nil }
        return person
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                searchField.padding(.top, 8)
                if let typed { list("Pay someone new", [typed]) }
                if !people.isEmpty { list("Sent to before", people) }
                HStack(spacing: 10) {
                    tile("To a bank account", detail: "A saved account", icon: "building.columns", title: "Send to a bank")
                    tile("Cash out to me", detail: "To my own bank", icon: "arrow.down.to.line", title: "Cash out")
                }
            }
        }
        .fliqScreen("Send money")
        .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
    }

    private var searchField: some View {
        HStack(spacing: 12) {
            Icon("magnifyingglass", size: 18).foregroundStyle(Theme.textSecondary)
            TextField("Name or @username", text: $search)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .font(.system(size: 17))
        }
        .padding(.horizontal, 18)
        .frame(height: 56)
        .background(Color.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(Theme.hairline))
    }

    private func list(_ heading: String, _ people: [DollarPerson]) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(heading).font(.system(size: 13)).foregroundStyle(Theme.textMuted).padding(.leading, 4)
            VStack(spacing: 0) {
                ForEach(people) { person in
                    NavigationLink { DollarThreadView(model: model, person: person, banks: banks) } label: { row(person) }
                    if person.id != people.last?.id { Rectangle().fill(Theme.hairline).frame(height: 1).padding(.leading, 72) }
                }
            }
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 16))
        }
    }

    private func row(_ person: DollarPerson) -> some View {
        HStack(spacing: 14) {
            PersonAvatar(name: person.name, size: 44)
            VStack(alignment: .leading, spacing: 2) {
                Text(person.name).font(.system(size: 16, weight: .medium)).foregroundStyle(Theme.textPrimary)
                Text(person.detail).font(.system(size: 13)).foregroundStyle(Theme.textMuted)
            }
            Spacer()
            Icon("chevron.right", size: 16).foregroundStyle(Theme.textTertiary)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .contentShape(Rectangle())
    }

    private func tile(_ label: String, detail: String, icon: String, title: String) -> some View {
        NavigationLink { DollarBankSendView(model: model, banks: banks, title: title) } label: {
            VStack(alignment: .leading, spacing: 10) {
                Icon(icon, size: 22).foregroundStyle(Theme.textPrimary)
                Text(label).font(.system(size: 15, weight: .medium)).foregroundStyle(Theme.textPrimary)
                Text(detail).font(.system(size: 12)).foregroundStyle(Theme.textMuted)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(16)
            .fliqGlass(RoundedRectangle(cornerRadius: 16), interactive: true)
        }
        .buttonStyle(.pressable)
    }
}

/// Pay a saved bank account: which account, how much, then the shared confirm sheet.
struct DollarBankSendView: View {
    let model: DollarModel
    let banks: [VerifiedAccount]
    let title: String
    @Environment(\.dismiss) private var dismiss
    @State private var bank: VerifiedAccount?
    @State private var text = ""
    @State private var draft: DollarSendDraft?
    @State private var problem: String?
    @State private var working = false

    private var amount: TokenAmount? { TokenAmount(decimalString: text).flatMap { $0 > .zero ? $0 : nil } }
    private var tooMuch: Bool { amount.map { $0 > model.available } ?? false }

    var body: some View {
        VStack(spacing: 16) {
            bankPicker.padding(.top, 16)
            HeroAmount(symbol: "$", value: text.isEmpty ? "0" : text)
            if tooMuch { Text("That's more than you have.").font(.system(size: 14)).foregroundStyle(Theme.warning) }
            if let problem { Text(problem).font(.system(size: 14)).foregroundStyle(Theme.warning) }
            Spacer()
            AmountKeypad(text: text) { typed in
                text = AmountTyping.clean(typed, previous: text)
                return text
            }
            Button("Review") { Task { await prepare() } }
                .buttonStyle(PrimaryButtonStyle(filled: true))
                .disabled(bank?.recipientId == nil || amount == nil || tooMuch || working)
        }
        .fliqScreen(title)
        .sheet(item: $draft) { draft in
            DollarConfirmView(model: model, draft: draft, arrives: DollarConfirmView.underAMinute) {
                self.draft = nil
                dismiss()
            }
            .presentationDragIndicator(.visible)
            .presentationCornerRadius(32)
            .presentationBackground(Color(hex: 0x161616))
        }
    }

    @ViewBuilder private var bankPicker: some View {
        let usable = banks.filter { $0.recipientId != nil }
        if usable.isEmpty {
            Text("Add a bank account in Settings first, then pay it from here.")
                .font(.system(size: 15))
                .foregroundStyle(Theme.textMuted)
        } else {
            Menu {
                ForEach(usable, id: \.self) { account in
                    Button("\(account.accountName) · \(account.bank)") { bank = account }
                }
            } label: {
                HStack {
                    Text(bank.map { "\($0.accountName) · \($0.bank)" } ?? "Choose a bank account")
                    Spacer()
                    Icon("chevron.down", size: 16)
                }
                .padding(16)
                .background(Theme.field, in: RoundedRectangle(cornerRadius: 14))
            }
            .foregroundStyle(Theme.textPrimary)
        }
    }

    private func prepare() async {
        guard let recipientId = bank?.recipientId, let amount else { return }
        working = true
        defer { working = false }
        do {
            draft = try await model.api.draftSend(to: .bank(recipientId: recipientId), usd: amount)
            problem = nil
        } catch {
            problem = "We couldn't set this up just now. Try again."
        }
    }
}
