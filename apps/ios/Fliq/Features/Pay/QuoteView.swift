import SwiftUI

struct QuoteView: View {
    let flow: PayFlow
    @Environment(AppEnvironment.self) private var environment

    var body: some View {
        if let quote = flow.quote {
            content(quote)
        }
    }

    private func content(_ quote: Quote) -> some View {
        VStack(spacing: 0) {
            // On a small phone the details scroll and the slide stays put, always in reach.
            ScrollView {
                VStack(spacing: 0) {
                    MoneyCrossing(quote: quote, account: flow.verified)
                        .padding(.top, 28)

                    VStack(spacing: 6) {
                        Text(flow.verified.map { "\($0.accountName.localizedCapitalized) gets" } ?? "They get")
                            .font(.system(size: 16))
                            .foregroundStyle(Theme.textSecondary)
                            .lineLimit(1)
                        HeroAmount(symbol: quote.currency.symbol, value: quote.receive.formatted())
                    }
                    .padding(.top, 34)

                    DetailCard {
                        DetailRow("Rate after fees", "$1 = " + Money.rate(quote.rate, quote.currency))
                        DetailRow("Fees", Money.fee(quote.fees.total, quote.currency))
                        DetailRow("Arrives", "Usually in minutes")
                        DetailRow(label: "Paid out by", isLast: true) {
                            HStack(spacing: 7) {
                                ProviderMark(provider: quote.provider, size: 18)
                                Text(quote.provider.displayName)
                            }
                        }
                    }
                    .padding(.top, 32)

                    // The hop to the provider's network has been taking up to hours, so nobody is promised seconds. It
                    // steps aside for a problem, so there is always room to read it.
                    if flow.errorMessage == nil {
                        Text("Banks are slow right now, so it can take up to an hour. We'll tell you the moment it lands.")
                            .font(.system(size: 13))
                            .foregroundStyle(Theme.textTertiary)
                            .multilineTextAlignment(.center)
                            .fixedSize(horizontal: false, vertical: true)
                            .padding(.horizontal, 24)
                            .padding(.top, 16)
                    }
                }
                .padding(.bottom, 16)
            }
            .scrollIndicators(.hidden)
            .scrollBounceBehavior(.basedOnSize)

            TimelineView(.periodic(from: .now, by: 1)) { context in
                countdown(quote, now: context.date)
            }
        }
        .fliqScreen("Confirm")
    }

    private func countdown(_ quote: Quote, now: Date) -> some View {
        let left = flow.secondsLeft(at: now)
        let expired = left == 0

        return VStack(spacing: 14) {
            VStack(spacing: 10) {
                HStack {
                    Text(expired ? "Rate expired" : "Rate held for")
                    Spacer()
                    Text(Duration.seconds(left).formatted(.time(pattern: .minuteSecond)))
                        .foregroundStyle(Theme.textPrimary)
                        .fontWeight(.medium)
                        .monospacedDigit()
                }
                .font(.system(size: 13))
                .foregroundStyle(Theme.textSecondary)
                ProgressView(value: Double(left), total: Double(quote.expiresIn))
                    .tint(Theme.textPrimary)
            }

            if let message = flow.overBalanceWithFeesMessage ?? flow.errorMessage {
                Text(message)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.warning)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
            }

            if expired {
                Button("Get a new quote") { Task { _ = await flow.fetchQuote() } }
                    .buttonStyle(PrimaryButtonStyle())
            } else if flow.isOverBalanceWithFees, let most = flow.mostWithFees, most > .zero {
                Button("Cash out $\(Money.dollars(most)) instead") { Task { await flow.useMostWithFees() } }
                    .buttonStyle(PrimaryButtonStyle(filled: true))
                    .disabled(flow.isQuoting)
                    .accessibilityIdentifier("quote.useMost")
            } else {
                SwipeToSend(
                    title: "Slide to send \(Money.local(quote.receive, quote.currency))",
                    isWorking: flow.isSending,
                    isEnabled: !flow.isOverBalanceWithFees,
                    action: send
                )
                .accessibilityIdentifier("quote.send")
            }
        }
        .padding(.bottom, 12)
    }

    /// Face ID, then the coins cross while the send is handed over, and the person is back on Home with it at the top.
    private func send() {
        Task {
            guard let quote = flow.quote, let trip = MoneyInFlight.Trip(flow) else { return }
            // The dollar wallet's own key asks for Face ID as it signs. Asking here too would ask twice for one payment.
            if environment.rail == .vault {
                let reason = "Send \(Money.local(quote.receive, quote.currency)) to \(flow.verified?.accountName ?? "this account")"
                guard await environment.biometrics.approve(reason) else { return }
            }
            let flight = environment.flight
            guard await flow.send(onSigned: { await flight.begin(trip) }) else { return flight.cancel(trip.id) }
            flight.begin(trip)
            flight.follow(flow, trip: trip.id)
            await flight.accept(trip.id)
            environment.router.resetUnseen()
        }
    }
}

/// What is about to happen, as a picture: dollars leave the balance, turn into the other money halfway, and go into the
/// bank.
private struct MoneyCrossing: View {
    let quote: Quote
    let account: VerifiedAccount?
    private static let size: CGFloat = 68
    private static let column: CGFloat = 132

    var body: some View {
        HStack(alignment: .top, spacing: 0) {
            end("$" + quote.amount.decimalString, "From your balance") { Color.clear }
            Spacer(minLength: 0)
            end(account?.institution ?? "Their bank", account.map { "Ending \($0.number.suffix(4))" } ?? "") { bank }
        }
        .background(alignment: .top) { coins.frame(height: Self.size) }
        .accessibilityElement(children: .combine)
    }

    private var coins: some View {
        CoinScene(still: 2.9) { context, size, t in
            let from = CGPoint(x: Self.column / 2, y: size.height / 2), to = CGPoint(x: size.width - Self.column / 2, y: size.height / 2)
            let crossing = CoinCrossing(from: .token("USDC"), to: .cash(quote.currency.symbol), radius: 12, start: from, end: to)
            // Already under way as the screen opens, so it reads at a glance.
            crossing.coins(at: t + 1.9).reversed().forEach { $0.draw(in: context) }
            let radius = Self.size / 2
            Coin(center: from, radius: radius, pitch: 0.2, yaw: 0.22 * sin(t * 0.9), front: .token("USDC"), thickness: radius * 0.2)
                .draw(in: context)
        }
    }

    private var bank: some View {
        InstitutionLogo(logoKey: account?.logoKey, name: account?.institution ?? "", size: Self.size)
            .overlay(alignment: .bottomTrailing) {
                Group {
                    if quote.currency == .ngn { NigeriaFlag(size: 24) } else if let country = account?.country { CountryFlag(country: country, size: 24) }
                }
                .background(Circle().fill(Color(dark: 0x121212, light: 0xFFFFFF)).padding(-3))
                .offset(x: 6, y: 5)
            }
    }

    private func end(_ title: String, _ detail: String, @ViewBuilder mark: () -> some View) -> some View {
        VStack(spacing: 3) {
            mark().frame(width: Self.size, height: Self.size).padding(.bottom, 9)
            Text(title).font(.system(size: 16, weight: .semibold)).foregroundStyle(Theme.textPrimary)
            Text(detail).font(.system(size: 13)).foregroundStyle(Theme.textSecondary)
        }
        .monospacedDigit()
        .lineLimit(1)
        .minimumScaleFactor(0.7)
        .frame(width: Self.column)
    }
}
