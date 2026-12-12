import SwiftUI

/// Paying a fliq person like messaging them: every payment between you as a bubble, and an amount box at the bottom
/// that sends with Face ID. Opens when Pay starts on someone already known.
struct PersonChatView: View {
    @Bindable var flow: PersonPayFlow
    @Environment(AppEnvironment.self) private var environment
    @State private var sentHere: [PaymentThread.Message] = []
    @FocusState private var typing: Bool

    private var account: String { flow.account ?? "" }
    private var name: String { flow.person?.displayName ?? FliqName.display(account) }

    var body: some View {
        VStack(spacing: 0) {
            header.padding(.top, 4)
            ScrollView {
                LazyVStack(spacing: 14) {
                    if messages.isEmpty, !flow.isSending { empty }
                    ForEach(messages) { PaymentBubble(message: $0) }
                    if flow.isSending, let amount = flow.amount { PaymentBubble(message: .init(id: "sending", amount: amount, outgoing: true, at: .now, status: "sending")) }
                }
                .padding(.vertical, 16)
            }
            .defaultScrollAnchor(.bottom)
            .scrollDismissesKeyboard(.interactively)
            .scrollIndicators(.hidden)
            composer
        }
        .fliqScreen()
        .task { await flow.lookUp() }
        .task { await flow.signing.check() }
        .animation(.snappy(duration: 0.25), value: messages)
        .animation(.snappy(duration: 0.25), value: flow.isSending)
    }

    /// The server's history with this person, plus sends made here that it hasn't listed yet.
    private var messages: [PaymentThread.Message] {
        let listed = PaymentThread(history: environment.activity.history, with: account).messages
        let pending = sentHere.filter { local in
            !listed.contains { $0.outgoing && $0.amount == local.amount && abs($0.at.timeIntervalSince(local.at)) < 300 }
        }
        return listed + pending
    }

    private var suggestions: [TokenAmount] {
        let usual = PaymentThread(history: environment.activity.history, with: account).usualAmounts
        return usual.isEmpty ? ["5", "10", "20"].compactMap { TokenAmount(decimalString: $0) } : usual
    }

    // MARK: Parts

    private var header: some View {
        VStack(spacing: 6) {
            PersonAvatar(name: name, photoURL: flow.person?.photoUrl.flatMap(URL.init(string:)), size: 64)
            Text(name).font(.system(size: 20, weight: .bold)).lineLimit(1)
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
        .padding(.bottom, 12)
        .overlay(alignment: .bottom) { Rectangle().fill(Theme.hairline).frame(height: 1) }
    }

    private var empty: some View {
        VStack(spacing: 6) {
            FliqUserMark(size: 40)
            Text("No payments yet").font(.system(size: 16, weight: .semibold))
            Text("Send \(name) dollars like a message. It lands in seconds, with no fee.")
                .font(.system(size: 14))
                .foregroundStyle(Theme.textSecondary)
                .multilineTextAlignment(.center)
        }
        .padding(.top, 40)
        .padding(.horizontal, 24)
    }

    private var composer: some View {
        VStack(spacing: 10) {
            HStack(spacing: 8) {
                ForEach(suggestions, id: \.self) { amount in
                    Button { flow.enterAmount(amount.decimalString) } label: {
                        Text("$" + Money.dollars(amount))
                            .font(.system(size: 15, weight: .semibold))
                            .padding(.horizontal, 16)
                            .frame(height: 36)
                            .fliqGlass(Capsule(), interactive: true)
                    }
                    .buttonStyle(.pressable)
                }
                Spacer(minLength: 0)
            }
            if let message = flow.errorMessage {
                Text(message)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.warning)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            HStack(spacing: 10) {
                HStack(spacing: 4) {
                    Text("$").foregroundStyle(Theme.textSecondary)
                    TextField("", text: Binding(get: { flow.amountText }, set: { flow.enterAmount($0) }), prompt: Text("0").foregroundStyle(Theme.textTertiary))
                        .keyboardType(.decimalPad)
                        .focused($typing)
                        .accessibilityIdentifier("chat.amount")
                    Spacer(minLength: 0)
                    Text("You have $\(Money.dollars(flow.available))")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.textTertiary)
                        .lineLimit(1)
                }
                .font(.system(size: 22, weight: .semibold))
                .padding(.horizontal, 20)
                .frame(height: 56)
                .fliqGlass(Capsule())
                Button { Task { await send() } } label: {
                    Group {
                        if flow.isSending {
                            ProgressView().tint(.black)
                        } else {
                            Icon("arrow.up", size: 22).foregroundStyle(.black)
                        }
                    }
                    .frame(width: 56, height: 56)
                    .background(flow.canPay ? Color.white : Color.white.opacity(0.3), in: Circle())
                }
                .buttonStyle(.pressable)
                .disabled(!flow.canPay)
                .accessibilityLabel("Send with Face ID")
            }
        }
        .padding(.bottom, 10)
    }

    private func send() async {
        guard let amount = flow.amount else { return }
        typing = false
        guard await flow.pay() else { return }
        sentHere.append(.init(id: UUID().uuidString, amount: amount, outgoing: true, at: .now, status: "sent"))
        flow.startAnother()
        await environment.refreshVault()
        await environment.refreshActivity()
    }
}

/// One payment in the conversation: yours on the right in white, theirs on the left.
struct PaymentBubble: View {
    let message: PaymentThread.Message

    var body: some View {
        let failed = !["paid", "sent", "received", "sending"].contains(message.status)
        return VStack(alignment: message.outgoing ? .trailing : .leading, spacing: 4) {
            Text("$" + Money.dollars(message.amount))
                .font(.system(size: 24, weight: .semibold))
                .monospacedDigit()
                .foregroundStyle(message.outgoing ? Color.black : Theme.textPrimary)
                .padding(.horizontal, 18)
                .padding(.vertical, 12)
                .background(
                    message.outgoing ? Color.white : Theme.surfaceRaised,
                    in: UnevenRoundedRectangle(
                        topLeadingRadius: 22, bottomLeadingRadius: message.outgoing ? 22 : 6,
                        bottomTrailingRadius: message.outgoing ? 6 : 22, topTrailingRadius: 22, style: .continuous
                    )
                )
                .opacity(message.status == "sending" || failed ? 0.55 : 1)
            Text(caption(message, failed: failed))
                .font(.system(size: 12))
                .foregroundStyle(failed ? Theme.warning : Theme.textTertiary)
                .padding(.horizontal, 6)
        }
        .frame(maxWidth: .infinity, alignment: message.outgoing ? .trailing : .leading)
        .transition(.move(edge: .bottom).combined(with: .opacity))
        .accessibilityElement(children: .combine)
    }

    private func caption(_ message: PaymentThread.Message, failed: Bool) -> String {
        if message.status == "sending" { return "Sending…" }
        if failed { return "Didn't go through · nothing moved" }
        let when = Calendar.current.isDateInToday(message.at)
            ? message.at.formatted(date: .omitted, time: .shortened)
            : message.at.formatted(.dateTime.day().month(.abbreviated).hour().minute())
        return "\(message.outgoing ? "Sent" : "Received") · \(when)"
    }

}
