import SwiftUI

/// One person's page: every payment with them as a conversation, and a box to pay them again like a message.
struct DollarThreadView: View {
    let model: DollarModel
    let person: DollarPerson
    let banks: [VerifiedAccount]
    @State private var text = ""
    @State private var draft: DollarSendDraft?
    @State private var problem: String?
    @State private var working = false
    @FocusState private var typing: Bool

    private var thread: [ActivityItem] { DollarPeople.thread(with: person, in: model.activity, banks: banks) }
    private var amount: TokenAmount? { TokenAmount(decimalString: text).flatMap { $0 > .zero ? $0 : nil } }
    private var tooMuch: Bool { amount.map { $0 > model.available } ?? false }
    private var arrives: String {
        if case .bank = person.recipient { return DollarConfirmView.underAMinute }
        return DollarConfirmView.rightAway
    }

    var body: some View {
        VStack(spacing: 0) {
            ScrollViewReader { reader in
                ScrollView {
                    LazyVStack(spacing: 12) {
                        if thread.isEmpty { empty }
                        ForEach(thread) { item in bubble(item).id(item.id) }
                    }
                    .padding(.vertical, 16)
                }
                .scrollDismissesKeyboard(.interactively)
                .onAppear { if let last = thread.last { reader.scrollTo(last.id, anchor: .bottom) } }
            }
            composer
        }
        .fliqScreen()
        .toolbar {
            ToolbarItem(placement: .principal) {
                HStack(spacing: 10) {
                    PersonAvatar(name: person.name, size: 32)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(person.name).font(.system(size: 15, weight: .semibold))
                        Text(person.detail).font(.system(size: 12)).foregroundStyle(Theme.textMuted)
                    }
                }
            }
        }
        .navigationBarTitleDisplayMode(.inline)
        .sheet(item: $draft) { draft in
            DollarConfirmView(model: model, draft: draft, arrives: arrives) {
                self.draft = nil
                text = ""
            }
            .presentationDetents([.large])
            .presentationDragIndicator(.visible)
            .presentationCornerRadius(32)
            .presentationBackground(Color(hex: 0x161616))
        }
    }

    private var empty: some View {
        VStack(spacing: 8) {
            PersonAvatar(name: person.name, size: 64)
            Text("Pay \(person.name)").font(.system(size: 17, weight: .semibold))
            Text("Your payments with them will show here.")
                .font(.system(size: 14))
                .foregroundStyle(Theme.textMuted)
        }
        .padding(.top, 48)
    }

    private func bubble(_ item: ActivityItem) -> some View {
        let line = DollarWords.line(item)
        let mine = !line.incoming
        return HStack {
            if mine { Spacer(minLength: 64) }
            VStack(alignment: .leading, spacing: 4) {
                Text(line.amount)
                    .font(Theme.hero(28))
                    .foregroundStyle(line.stopped ? Theme.textMuted : mine ? Theme.textPrimary : Theme.confirmed)
                    .strikethrough(line.stopped)
                Text("\(item.at.formatted(date: .abbreviated, time: .shortened)) · \(DollarPeople.bubbleStatus(item))")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.textSecondary)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .background(mine ? Theme.surfaceRaised : Theme.surface, in: UnevenRoundedRectangle(
                topLeadingRadius: 20, bottomLeadingRadius: mine ? 20 : 6, bottomTrailingRadius: mine ? 6 : 20, topTrailingRadius: 20
            ))
            .overlay(alignment: .center) {
                if mine {
                    UnevenRoundedRectangle(topLeadingRadius: 20, bottomLeadingRadius: 20, bottomTrailingRadius: 6, topTrailingRadius: 20)
                        .strokeBorder(Color.white.opacity(0.12))
                }
            }
            if !mine { Spacer(minLength: 64) }
        }
        .accessibilityElement(children: .combine)
    }

    private var composer: some View {
        VStack(spacing: 10) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(DollarPeople.quickAmounts(again: DollarPeople.lastSent(in: thread)), id: \.self) { quick in
                        Button(quick.label) { text = quick.amount.decimalString }
                            .font(.system(size: 14, weight: .medium))
                            .padding(.horizontal, 14)
                            .frame(height: 36)
                            .fliqGlass(Capsule(), tint: quick.again ? Color(hex: 0x7158FF) : nil, interactive: true)
                            .buttonStyle(.pressable)
                    }
                }
            }
            if let message = problem ?? (tooMuch ? "That's more than you have." : nil) {
                Text(message).font(.system(size: 13)).foregroundStyle(Theme.warning)
            }
            HStack(spacing: 10) {
                HStack(spacing: 4) {
                    Text("$").font(.system(size: 20, weight: .light)).foregroundStyle(Theme.textSecondary)
                    TextField("0", text: $text)
                        .keyboardType(.decimalPad)
                        .focused($typing)
                        .font(.system(size: 20, weight: .light).monospacedDigit())
                        .onChange(of: text) { _, typed in text = AmountTyping.clean(typed, previous: text) }
                        .accessibilityLabel("Amount in dollars")
                }
                .padding(.horizontal, 18)
                .frame(height: 52)
                .background(Color.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 16))
                .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(Theme.hairline))
                Button { Task { await prepare() } } label: {
                    if working { ProgressView().tint(.black) } else { Text("Send") }
                }
                .buttonStyle(PrimaryButtonStyle(filled: true))
                .frame(width: 96)
                .disabled(amount == nil || tooMuch || working)
            }
        }
        .padding(.top, 10)
        .padding(.bottom, 8)
    }

    private func prepare() async {
        guard let amount else { return }
        working = true
        defer { working = false }
        do {
            typing = false
            draft = try await model.api.draftSend(to: person.recipient, usd: amount)
            problem = nil
        } catch {
            problem = "We couldn't set this up just now. Try again."
        }
    }
}

extension DollarSendDraft: Identifiable {
    var id: String { sendId }
}
