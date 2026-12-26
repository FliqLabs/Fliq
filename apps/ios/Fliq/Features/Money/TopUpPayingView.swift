import SwiftUI

/// The account to pay, with each value copyable where it is shown, a live countdown, and where the money is.
struct TopUpPayingView: View {
    let topUp: BankTopUp
    /// The naira the person chose. Paycrest adds its fee, so the amount to send is a little higher.
    var requested: Int?
    /// The verified name. Paycrest returns money paid from an account in any other name.
    var payerName: String?
    let onDone: () -> Void
    @State private var copied: String?
    /// After "I've sent it" the screen stays and watches, the way a transfer feels in a bank app.
    @State private var sent = false

    /// Paycrest's exact figure, kobo included: a transfer short by even 14 kobo is sent back.
    private var exact: Decimal { Decimal(string: topUp.naira, locale: Locale(identifier: "en_US_POSIX")) ?? 0 }
    private var received: Bool { topUp.state == .paidIn }
    /// The bank partner has the naira and is looking at the payment before it sends the dollars.
    private var checking: Bool { topUp.isBeingChecked }
    /// Moves every second, so the account leaves the screen the moment its time is up.
    @State private var now = Date()
    /// Paycrest stops watching the account at payBy: the number is never shown or copied after that.
    private var closed: Bool { !received && now >= topUp.payBy }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                header
                if closed {
                    closedCard
                } else if checking {
                    checkingCard
                } else {
                    if !received { payFromCard }
                    accountCard
                    TopUpProgress(received: received, sent: sent)
                }
            }
            .padding(.top, 12)
        }
        .scrollIndicators(.hidden)
        .safeAreaInset(edge: .bottom) {
            VStack(spacing: 10) {
                if closed {
                    Button("Start again", action: onDone)
                        .buttonStyle(PrimaryButtonStyle(capsule: true, glass: true))
                } else if received || !sent {
                    Button(received ? "Done" : "I've sent it") {
                        if received { onDone() } else { withAnimation(.smooth(duration: 0.3)) { sent = true } }
                    }
                    .buttonStyle(PrimaryButtonStyle(capsule: true, glass: true))
                } else {
                    Text("You can leave this screen. Your balance updates the moment it lands.")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.textTertiary)
                        .multilineTextAlignment(.center)
                    Button("Back to Home", action: onDone)
                        .buttonStyle(PrimaryButtonStyle(capsule: true, glass: true))
                }
            }
            .padding(.top, 8)
        }
        .sensoryFeedback(.success, trigger: copied) { _, now in now != nil }
        .task {
            while !Task.isCancelled {
                now = Date()
                try? await Task.sleep(for: .seconds(1))
            }
        }
    }

    /// Both ways it can end, and the one thing not to do, said before anyone has to ask.
    private var checkingCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                Image(systemName: "clock.badge.checkmark")
                    .font(.system(size: 20, weight: .semibold))
                    .foregroundStyle(Theme.warning)
                Text("Your naira arrived")
                    .font(.system(size: 17, weight: .semibold))
            }
            Text("Our banking partner is checking this payment before the dollars are sent. It is a routine check. It can take a few minutes, and sometimes a few days.")
                .font(.system(size: 14))
                .foregroundStyle(Theme.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
            Text(MoneyTiming.checkedOutcome)
                .font(.system(size: 14, weight: .medium))
                .fixedSize(horizontal: false, vertical: true)
            Text("We'll notify you the moment it moves.")
                .font(.system(size: 13))
                .foregroundStyle(Theme.textTertiary)
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.warning.opacity(0.1), in: RoundedRectangle(cornerRadius: 24, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 24, style: .continuous).strokeBorder(Theme.warning.opacity(0.25)))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("topup.checking")
    }

    private var closedCard: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("This account has closed")
                .font(.system(size: 17, weight: .semibold))
            Text("Don't send money to it. Start again for a new account. If you already sent money, keep your bank receipt and contact support.")
                .font(.system(size: 14))
                .foregroundStyle(Theme.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .fliqGlass(RoundedRectangle(cornerRadius: 24, style: .continuous))
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(checking ? "We're checking your payment of" : received ? "Payment received" : closed ? "Time ran out for" : sent ? "Watching for your transfer of" : "Send exactly")
                .font(.system(size: 15))
                .foregroundStyle(Theme.textSecondary)
            HStack(alignment: .center, spacing: 12) {
                Text(Self.nairaText(exact))
                    .font(.system(size: 42, weight: .bold))
                    .monospacedDigit()
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                Spacer(minLength: 0)
                if !received && !closed { copyButton(Self.plain(exact), key: "amount") }
            }
            if let requested, exact > Decimal(requested) {
                Text("\(Money.local(requested, .ngn)) + \(Self.nairaText(exact - Decimal(requested))) Paycrest fee")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.textSecondary)
            }
            HStack(spacing: 8) {
                Text("You get \(DollarWords.dollars(topUp.usd))")
                    .font(.system(size: 13, weight: .semibold))
                    .padding(.horizontal, 10)
                    .frame(height: 28)
                    .background(Theme.confirmed.opacity(0.18), in: Capsule())
                    .foregroundStyle(Theme.confirmed)
                if !received && !closed { Countdown(until: topUp.payBy) }
            }
        }
    }

    /// Said before the account number, so nobody pays from someone else's account and waits for a refund.
    private var payFromCard: some View {
        HStack(alignment: .top, spacing: 12) {
            Icon("person.crop.circle.badge.checkmark", size: 24)
                .foregroundStyle(Theme.warning)
            VStack(alignment: .leading, spacing: 4) {
                Text("Pay from an account in your name")
                    .font(.system(size: 15, weight: .semibold))
                if let payerName, !payerName.isEmpty {
                    Text(payerName.uppercased())
                        .font(.system(size: 14, weight: .semibold, design: .monospaced))
                        .foregroundStyle(Theme.textPrimary)
                }
                Text("Any of your banks works. Money from an account in another name goes back to it, and nothing is added.")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.warning.opacity(0.1), in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(Theme.warning.opacity(0.25)))
    }

    private var accountCard: some View {
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                Text(String(topUp.bankName.prefix(1)))
                    .font(.system(size: 17, weight: .bold))
                    .frame(width: 40, height: 40)
                    .background(Theme.wash(0.1), in: Circle())
                VStack(alignment: .leading, spacing: 2) {
                    Text(topUp.bankName).font(.system(size: 16, weight: .semibold))
                    Text(topUp.accountName).font(.system(size: 13)).foregroundStyle(Theme.textSecondary).lineLimit(1)
                }
                Spacer(minLength: 0)
            }
            .padding(16)
            Divider().overlay(Theme.wash(0.08))
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Account number").font(.system(size: 13)).foregroundStyle(Theme.textSecondary)
                    Text(grouped(topUp.accountNumber))
                        .font(.system(size: 24, weight: .semibold, design: .monospaced))
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                }
                Spacer(minLength: 0)
                copyButton(topUp.accountNumber, key: "account")
            }
            .padding(16)
        }
        .fliqGlass(RoundedRectangle(cornerRadius: 24, style: .continuous))
    }

    private func copyButton(_ value: String, key: String) -> some View {
        let done = copied == key
        return Button {
            UIPasteboard.general.string = value
            withAnimation(.snappy(duration: 0.2)) { copied = key }
            Task {
                try? await Task.sleep(for: .seconds(1.6))
                if copied == key { withAnimation(.snappy(duration: 0.2)) { copied = nil } }
            }
        } label: {
            Label(done ? "Copied" : "Copy", systemImage: done ? "checkmark" : "doc.on.doc")
                .font(.system(size: 14, weight: .semibold))
                .padding(.horizontal, 14)
                .frame(height: 38)
                .foregroundStyle(done ? Theme.confirmed : Theme.textPrimary)
                .fliqGlass(Capsule(), interactive: true)
                .contentTransition(.symbolEffect(.replace))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(done ? "Copied" : "Copy \(key == "amount" ? "amount" : "account number")")
    }

    /// ₦10,030.14, or ₦10,030 when there are no kobo.
    static func nairaText(_ value: Decimal) -> String {
        let style = Decimal.FormatStyle.number.locale(Locale(identifier: "en_NG")).grouping(.automatic)
        let hasKobo = value != value.rounded(scale: 0)
        return "₦" + value.formatted(hasKobo ? style.precision(.fractionLength(2)) : style.precision(.fractionLength(0)))
    }

    /// What banks accept in the amount field: digits and a point, no symbol or commas.
    static func plain(_ value: Decimal) -> String {
        value.formatted(.number.locale(Locale(identifier: "en_US_POSIX")).grouping(.never).precision(.fractionLength(0...2)))
    }

    /// 0123 456 789 reads back easier than ten digits in a row.
    private func grouped(_ number: String) -> String {
        guard number.count == 10 else { return number }
        let digits = Array(number)
        return String(digits[0..<4]) + " " + String(digits[4..<7]) + " " + String(digits[7...])
    }
}

/// Minutes and seconds left to pay, amber in the last five minutes.
private struct Countdown: View {
    let until: Date

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            let left = max(0, Int(until.timeIntervalSince(context.date)))
            Label(left > 0 ? String(format: "Pay within %d:%02d", left / 60, left % 60) : "Time is up", systemImage: "clock")
                .font(.system(size: 13, weight: .semibold))
                .monospacedDigit()
                .padding(.horizontal, 10)
                .frame(height: 28)
                .foregroundStyle(left < 300 ? Theme.warning : Theme.textSecondary)
                .background(Theme.wash(0.08), in: Capsule())
        }
    }
}

/// Where the money is: your transfer, the naira arriving, then the dollars in your balance.
private struct TopUpProgress: View {
    let received: Bool
    let sent: Bool
    @State private var pulse = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            step(
                sent ? "Looking for your transfer" : "Waiting for your transfer",
                detail: sent ? "Banks usually take under a minute" : "Send it from your bank app",
                state: received ? .done : .active
            )
            line(done: received)
            step("Naira received", detail: "Turning it into dollars, about a minute", state: received ? .active : .waiting)
            line(done: false)
            step("Dollars in your balance", detail: "About a minute after your naira arrives", state: .waiting)
            Text(MoneyTiming.deposit)
                .font(.system(size: 12))
                .foregroundStyle(Theme.textTertiary)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.top, 12)
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .fliqGlass(RoundedRectangle(cornerRadius: 24, style: .continuous))
        .onAppear { withAnimation(.easeInOut(duration: 1).repeatForever()) { pulse = true } }
    }

    private enum StepState { case waiting, active, done }

    private func step(_ title: String, detail: String, state: StepState) -> some View {
        HStack(alignment: .top, spacing: 12) {
            ZStack {
                switch state {
                case .done: Image(systemName: "checkmark.circle.fill").foregroundStyle(Theme.confirmed)
                case .active:
                    Circle().fill(Theme.warning).frame(width: 10, height: 10)
                        .overlay(Circle().stroke(Theme.warning.opacity(0.5), lineWidth: 6).scaleEffect(pulse ? 1.8 : 1).opacity(pulse ? 0 : 1))
                case .waiting: Circle().strokeBorder(Theme.wash(0.25), lineWidth: 1.5).frame(width: 12, height: 12)
                }
            }
            .frame(width: 22, height: 22)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.system(size: 15, weight: state == .active ? .semibold : .regular))
                    .foregroundStyle(state == .waiting ? Theme.textTertiary : Theme.textPrimary)
                if state == .active { Text(detail).font(.system(size: 12)).foregroundStyle(Theme.textSecondary) }
            }
        }
    }

    private func line(done: Bool) -> some View {
        Rectangle()
            .fill(done ? Theme.confirmed : Theme.wash(0.12))
            .frame(width: 2, height: 18)
            .padding(.leading, 10)
    }
}

private extension Decimal {
    func rounded(scale: Int) -> Decimal {
        var source = self
        var result = Decimal()
        NSDecimalRound(&result, &source, scale, .plain)
        return result
    }
}
