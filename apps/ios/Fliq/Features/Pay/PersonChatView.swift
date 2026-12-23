import SwiftUI

/// Paying a fliq person like messaging them: every payment between you as a bubble, and an amount box at the bottom
/// that sends with Face ID. Opens when Pay starts on someone already known.
struct PersonChatView: View {
    @Bindable var flow: PersonPayFlow
    @Environment(AppEnvironment.self) private var environment
    @State private var sentHere: [PaymentThread.Message] = []
    /// When the send in flight started, to tell it apart in Activity from an earlier send of the same amount.
    @State private var sendingSince: Date?
    @FocusState private var typing: Bool

    private static let bottomID = "bottom"

    private var account: String { flow.account ?? "" }
    private var name: String { flow.person?.displayName ?? FliqName.display(account) }
    private var photo: URL? { flow.person?.photoUrl.flatMap(URL.init(string:)) }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(spacing: 0) {
                    profile.padding(.top, 8).padding(.bottom, 28)
                    if rows.isEmpty, !flow.isSending { empty }
                    ForEach(rows) { row in
                        switch row.kind {
                        case .day(let title): DayLabel(title: title)
                        case .payment(let message, let showsCaption): PaymentBubble(message: message, showsCaption: showsCaption)
                        }
                    }
                    if flow.isSending, let amount = flow.amount, !isListed(amount) {
                        PaymentBubble(message: .init(id: "sending", amount: amount, outgoing: true, at: .now, status: "sending"), showsCaption: true)
                    }
                    Color.clear.frame(height: 1).id(Self.bottomID)
                }
                .padding(.horizontal, 16)
            }
            .scrollDismissesKeyboard(.interactively)
            .scrollIndicators(.hidden)
            .defaultScrollAnchor(.bottom)
            .safeAreaInset(edge: .bottom, spacing: 0) { composer }
            .onChange(of: rows.count) { proxy.scrollTo(Self.bottomID, anchor: .bottom) }
            .onChange(of: flow.isSending) { proxy.scrollTo(Self.bottomID, anchor: .bottom) }
            .onChange(of: typing) { if typing { withAnimation { proxy.scrollTo(Self.bottomID, anchor: .bottom) } } }
        }
        .background { Theme.ground.ignoresSafeArea() }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .principal) {
                HStack(spacing: 8) {
                    PersonAvatar(name: name, photoURL: photo, size: 28)
                    Text(name).font(.system(size: 16, weight: .semibold)).lineLimit(1)
                }
            }
        }
        .task { await flow.lookUp() }
        .task { await flow.signing.check() }
    }

    // MARK: Rows

    /// The send in flight is already in Activity (a refresh can list it, failed or sent, before this iPhone hears the
    /// outcome), so its bubble would show the one payment twice.
    /// Only what was listed after this send started counts, so a second send of the same amount still shows.
    private func isListed(_ amount: TokenAmount) -> Bool {
        guard let since = sendingSince else { return false }
        return PaymentThread(history: environment.activity.history, with: account).messages.contains {
            $0.outgoing && $0.amount == amount && $0.at >= since
        }
    }

    /// Payments with a day label where the day changes, and a caption only under the last bubble of a run.
    private var rows: [ThreadRow] {
        let listed = PaymentThread(history: environment.activity.history, with: account).messages
        let pending = sentHere.filter { local in
            !listed.contains { $0.outgoing && $0.amount == local.amount && abs($0.at.timeIntervalSince(local.at)) < 300 }
        }
        let messages = listed + pending
        var rows: [ThreadRow] = []
        for (index, message) in messages.enumerated() {
            let previous = index > 0 ? messages[index - 1] : nil
            if previous.map({ !Calendar.current.isDate($0.at, inSameDayAs: message.at) }) ?? true {
                rows.append(ThreadRow(id: "day-\(message.id)", kind: .day(DayLabel.title(for: message.at))))
            }
            let next = index + 1 < messages.count ? messages[index + 1] : nil
            let endsRun = next.map { $0.outgoing != message.outgoing || !Calendar.current.isDate($0.at, inSameDayAs: message.at) } ?? true
            let failed = PaymentBubble.isFailed(message.status)
            rows.append(ThreadRow(id: message.id, kind: .payment(message, showsCaption: endsRun || failed)))
        }
        return rows
    }

    private var suggestions: [TokenAmount] {
        let usual = PaymentThread(history: environment.activity.history, with: account).usualAmounts
        return usual.isEmpty ? ["5", "10", "20"].compactMap { TokenAmount(decimalString: $0) } : usual
    }

    // MARK: Parts

    private var profile: some View {
        VStack(spacing: 4) {
            PersonAvatar(name: name, photoURL: photo, size: 56)
                .padding(.bottom, 4)
            Group {
                if let person = flow.person {
                    Text("\(FliqName.display(person.nearAccount)) · on fliq since \(person.memberSince.formatted(.dateTime.month(.abbreviated).year()))")
                } else if flow.lookupFailed {
                    Text("No one on fliq has that name").foregroundStyle(Theme.warning)
                } else {
                    Text(FliqName.display(account))
                }
            }
            .font(.system(size: 13))
            .foregroundStyle(Theme.textSecondary)
            .lineLimit(1)
        }
        .frame(maxWidth: .infinity)
    }

    private var empty: some View {
        VStack(spacing: 6) {
            Text("No payments yet").font(.system(size: 15, weight: .semibold))
            Text("Send \(name) dollars like a message. It lands in seconds, with no fee.")
                .font(.system(size: 13))
                .foregroundStyle(Theme.textSecondary)
                .multilineTextAlignment(.center)
        }
        .padding(.top, 24)
        .padding(.horizontal, 24)
    }

    private var composer: some View {
        VStack(spacing: 8) {
            HStack(spacing: 8) {
                ForEach(suggestions, id: \.self) { amount in
                    Button { flow.enterAmount(amount.decimalString) } label: {
                        Text("$" + Money.dollars(amount))
                            .font(.system(size: 14, weight: .semibold))
                            .padding(.horizontal, 14)
                            .frame(height: 32)
                            .fliqGlass(Capsule(), interactive: true)
                    }
                    .buttonStyle(.plain)
                }
                Spacer(minLength: 0)
            }
            if let message = flow.errorMessage {
                Text(message)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.warning)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            HStack(spacing: 8) {
                HStack(spacing: 2) {
                    Text("$").foregroundStyle(Theme.textSecondary)
                    TextField("", text: Binding(get: { flow.amountText }, set: { flow.enterAmount($0) }), prompt: Text("0").foregroundStyle(Theme.textTertiary))
                        .keyboardType(.decimalPad)
                        .focused($typing)
                        .accessibilityIdentifier("chat.amount")
                    Spacer(minLength: 0)
                    Text("You have $\(Money.dollars(flow.available))")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.textTertiary)
                        .lineLimit(1)
                }
                .font(.system(size: 17, weight: .semibold))
                .padding(.horizontal, 16)
                .frame(height: 46)
                .fliqGlass(Capsule())
                Button { Task { await send() } } label: {
                    Group {
                        if flow.isSending {
                            ProgressView().tint(Theme.onInverse)
                        } else {
                            Icon("arrow.up", size: 18).foregroundStyle(flow.canPay ? Theme.onInverse : Theme.textTertiary)
                        }
                    }
                    .frame(width: 46, height: 46)
                    .background { if flow.canPay || flow.isSending { Circle().fill(Theme.inverse) } }
                    .fliqGlass(Circle(), interactive: true)
                }
                .buttonStyle(.plain)
                .disabled(!flow.canPay)
                .accessibilityLabel("Send with Face ID")
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, 10)
        .padding(.bottom, 6)
        .background {
            LinearGradient(colors: [Theme.base.opacity(0), Theme.base.opacity(0.85)], startPoint: .top, endPoint: .center)
                .ignoresSafeArea()
        }
    }

    private func send() async {
        guard let amount = flow.amount else { return }
        typing = false
        // A little before the tap, so a server clock a moment behind this iPhone's still matches.
        sendingSince = .now.addingTimeInterval(-5)
        guard await flow.pay() else { return }
        withAnimation(.snappy(duration: 0.25)) {
            sentHere.append(.init(id: UUID().uuidString, amount: amount, outgoing: true, at: .now, status: "sent"))
            flow.startAnother()
        }
        await environment.refreshVault()
        await environment.refreshActivity()
    }
}

private struct ThreadRow: Identifiable {
    enum Kind {
        case day(String)
        case payment(PaymentThread.Message, showsCaption: Bool)
    }

    let id: String
    let kind: Kind
}

/// "Today", "Yesterday" or the date, centred between runs of bubbles.
struct DayLabel: View {
    let title: String

    var body: some View {
        Text(title)
            .font(.system(size: 12, weight: .medium))
            .foregroundStyle(Theme.textTertiary)
            .frame(maxWidth: .infinity)
            .padding(.top, 18)
            .padding(.bottom, 8)
    }

    static func title(for date: Date) -> String {
        if Calendar.current.isDateInToday(date) { return "Today" }
        if Calendar.current.isDateInYesterday(date) { return "Yesterday" }
        return date.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated))
    }
}

/// One payment in the conversation: yours on the right in white, theirs on the left in glass.
struct PaymentBubble: View {
    /// Only an answer that the money did not move counts as failed. "pending" is a send Solana is still
    /// confirming, so it reads as sending, never as failed.
    static let stopped: Set<String> = ["failed", "refunded", "expired"]
    static func isFailed(_ status: String) -> Bool { stopped.contains(status) }
    static func isInFlight(_ status: String) -> Bool { status == "sending" || status == "pending" }

    let message: PaymentThread.Message
    var showsCaption = true

    private var failed: Bool { Self.isFailed(message.status) }

    var body: some View {
        let shape = UnevenRoundedRectangle(
            topLeadingRadius: 18, bottomLeadingRadius: message.outgoing ? 18 : 6,
            bottomTrailingRadius: message.outgoing ? 6 : 18, topTrailingRadius: 18, style: .continuous
        )
        VStack(alignment: message.outgoing ? .trailing : .leading, spacing: 3) {
            Text("$" + Money.dollars(message.amount))
                .font(.system(size: 17, weight: .semibold))
                .monospacedDigit()
                .foregroundStyle(message.outgoing ? Theme.onInverse : Theme.textPrimary)
                .padding(.horizontal, 14)
                .padding(.vertical, 9)
                .background { if message.outgoing { shape.fill(Theme.inverse) } }
                .fliqGlass(shape)
                .opacity(Self.isInFlight(message.status) || failed ? 0.55 : 1)
            if showsCaption {
                Text(caption)
                    .font(.system(size: 11))
                    .foregroundStyle(failed ? Theme.warning : Theme.textTertiary)
                    .padding(.horizontal, 4)
            }
        }
        .frame(maxWidth: .infinity, alignment: message.outgoing ? .trailing : .leading)
        .padding(.bottom, showsCaption ? 10 : 4)
        .transition(.move(edge: .bottom).combined(with: .opacity))
        .accessibilityElement(children: .combine)
    }

    private var caption: String {
        if Self.isInFlight(message.status) { return "Sending…" }
        if failed { return "Didn't go through · nothing moved" }
        return "\(message.outgoing ? "Sent" : "Received") · \(message.at.formatted(date: .omitted, time: .shortened))"
    }
}
