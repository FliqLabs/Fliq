import SwiftUI

/// What one Activity row says, worked out once from either a live payout on this iPhone or a row from
/// `GET /activity`, so the Activity list, Home's Recent card and the detail sheet always agree.
struct ActivityLine: Identifiable {
    enum Badge {
        case bank(name: String, logoKey: String?)
        case agent(AgentApp)
        case source(DepositSource)
        case incoming
        case nigerianBank
        case person(name: String, photo: URL?, incoming: Bool)
    }

    enum Outcome { case done, moving, refunded, refused, failed }

    struct Step {
        let title: String
        let detail: String
        let done: Bool
    }

    /// A bank deposit the bank partner has received and is checking before it sends the dollars.
    var isBeingChecked = false
    /// A bank deposit the bank partner sent back to the account it came from.
    var isSentBackToBank = false

    let id: String
    let date: Date
    let badge: Badge
    let title: String
    let subtitle: String
    let amount: String
    let dollars: String?
    let statusText: String
    let statusColor: Color
    let outcome: Outcome
    let category: String
    let facts: [(String, String)]
    let steps: [Step]
    let payoutId: String?
    /// The NEAR transaction, when the API knows it, so a receipt can link to it.
    var txHash: String?
    /// The receiving side's own reference for a cash-out, when this phone has it.
    var bankReference: String?
    var bankReferenceName = Currency.ngn.payoutReferenceName
    /// Money coming to the person, and how many dollars of it, for the pill at the top of Home.
    var isIncoming = false
    var usd: TokenAmount?

    var isAgent: Bool { if case .agent = badge { true } else { false } }
}

extension ActivityLine {
    init(_ row: ActivityStore.Row, institutions: [String: Institution]) {
        switch row {
        case .local(let entry): self.init(entry: entry, institutions: institutions)
        case .history(let item): self.init(item: item, institutions: institutions)
        }
    }

    private init(entry: ActivityStore.Entry, institutions: [String: Institution]) {
        let payout = entry.payout
        let bank = institutions[payout.account.bank] ?? Institution.supported.first { $0.code == payout.account.bank }
        let provider = payout.provider.displayName
        var agentName: String?
        if case .agent(let name) = entry.source { agentName = name }
        let outcome = Self.outcome(of: payout.state.stage)
        id = "local-" + payout.payoutId
        date = entry.startedAt
        badge = agentName.map { .agent(AgentApp.named($0)) } ?? .bank(name: payout.accountName, logoKey: bank?.logoKey)
        title = agentName.map { "\($0) · \(payout.accountName)" } ?? payout.accountName
        subtitle = Self.join(date, provider, bank?.name, payout.seconds.map { "\($0)s" })
        amount = outcome == .refunded ? "$" + payout.amount.decimalString : Money.local(payout.receive, payout.currency)
        dollars = outcome == .refunded ? nil : "$" + payout.amount.decimalString
        let status = Self.status(outcome)
        statusText = status.0
        statusColor = status.1
        self.outcome = outcome
        category = "Cash out"
        facts = [
            ("Status", statusText),
            ("They receive", Money.local(payout.receive, payout.currency)),
            ("From your balance", "$" + payout.amount.decimalString),
            ("Rate", "$1 = \(payout.currency.symbol)\(payout.rate.formatted(.number.precision(.fractionLength(2))))"),
            ("Paid out by", provider),
            ("Bank", bank?.name ?? payout.account.bank),
            ("Account", "•••• " + String(payout.account.number.suffix(4))),
            ("Reference", payout.payoutId),
        ] + (agentName.map { [("Agent", $0)] } ?? [])
        steps = Self.payoutSteps(outcome, at: date, seconds: payout.seconds, bank: bank?.name, provider: provider)
        payoutId = payout.payoutId
        bankReference = payout.bankReference
        bankReferenceName = payout.currency.payoutReferenceName
    }

    private init(item: ActivityItem, institutions: [String: Institution]) {
        let bank = item.party.institution.flatMap { code in institutions[code] ?? Institution.supported.first { $0.code == code } }
        let provider = item.provider.map { ProviderID(rawValue: $0)?.displayName ?? $0.capitalized }
        let outcome = Self.outcome(of: item)
        id = item.id
        date = item.at
        let party = Self.readable(item.party.name)
        title = item.agent.map { "\($0.name) · \(party)" } ?? party
        let notReceived = item.kind == .deposit && outcome == .failed
        if notReceived {
            amount = item.token ?? item.headline
        } else {
            amount = item.kind == .payout && outcome == .refunded ? item.usd.map { "$" + $0 } ?? item.headline : item.headline
        }
        self.outcome = outcome
        let checking = item.isBankDeposit && outcome == .moving && item.reason == "under_review"
        let sentBack = item.isBankDeposit && item.status == "refunded"
        let status = checking ? ("Being checked", Theme.warning)
            : sentBack ? ("Sent back to your bank", Theme.textSecondary)
            : Self.status(outcome, kind: item.kind)
        statusText = status.0
        statusColor = status.1
        isBeingChecked = checking
        isSentBackToBank = sentBack
        payoutId = item.kind == .payout ? item.refId : nil
        txHash = item.txHash
        isIncoming = item.kind == .deposit || item.kind == .transferIn
        usd = item.usd.flatMap(TokenAmount.init(decimalString:))

        switch item.kind {
        case .deposit:
            badge = item.isBankDeposit ? .nigerianBank : item.depositSource.map(Badge.source) ?? .incoming
            subtitle = Self.join(date, item.seconds.map { "\($0)s" })
            category = "Deposit"
            let chain = item.isBankDeposit ? "your bank" : item.depositSource?.chainId.capitalized ?? "another chain"
            let sent = item.isBankDeposit
                ? Step(title: "Paid from your bank", detail: Self.time(date), done: true)
                : Step(title: "Sent on \(chain)", detail: Self.time(date), done: true)
            if item.reason == "bank_stopped" {
                dollars = nil
                steps = [sent, Step(title: "Stopped before your balance", detail: "If you sent money, it's safe. Keep your bank receipt. " + DepositFailure.contactUs, done: false)]
                facts = [("Status", "Stopped"), ("Reference", item.refId)]
            } else if notReceived, item.status == "expired" {
                dollars = nil
                steps = [Step(title: DepositFailure.notReceived, detail: "Nothing arrived before this address closed. If you sent money, contact us and we'll sort it out.", done: false)]
                facts = [("Status", statusText), ("Network", chain), ("Reference", item.refId)]
            } else if sentBack {
                dollars = nil
                let wrongPayer = item.reason == "payer_mismatch" || item.reason == "payer_unverified"
                steps = [sent, Step(title: "Sent back to your bank", detail: wrongPayer ? MoneyTiming.wrongPayer : MoneyTiming.sentBack, done: true)]
                facts = [("Status", statusText), ("You sent", item.token ?? ""), ("Network", chain), ("Reference", item.refId)]
            } else if checking {
                dollars = item.token
                steps = [sent, Step(title: "Being checked by our banking partner", detail: MoneyTiming.checkedOutcome, done: false)]
                facts = [("Status", statusText), ("You sent", item.token ?? ""), ("You get", item.usd.map { "$" + $0 } ?? ""), ("Network", chain), ("Reference", item.refId)]
            } else if notReceived, item.status == "refunded" {
                dollars = nil
                steps = [sent, Step(title: "Sent back to you", detail: "Your money is safe. Add it back to your balance from Home.", done: true)]
                facts = [("Status", "Refunded to you"), ("You sent", item.token ?? ""), ("Network", chain), ("Reference", item.refId)]
            } else if notReceived {
                dollars = nil
                steps = [sent, Step(title: DepositFailure.notReceived, detail: DepositFailure.contactUs, done: false)]
                facts = [("Status", statusText), ("You sent", item.token ?? ""), ("Network", chain), ("Reference", item.refId)]
            } else {
                dollars = item.token
                // A time is shown only for what has happened: a deposit still on its way says how long it usually takes.
                let landing = outcome == .done
                    ? Step(title: "Delivered to your balance", detail: Self.time(date.addingTimeInterval(Double(item.seconds ?? 0))), done: true)
                    : Step(title: "Arriving in your balance", detail: item.isBankDeposit ? MoneyTiming.usual : "On its way", done: false)
                steps = [sent, landing]
                facts = [("Status", statusText), ("You sent", item.token ?? ""), (outcome == .done ? "Delivered" : "You get", item.usd.map { "$" + $0 } ?? ""), ("Network", chain), ("Reference", item.refId)]
            }
        case .transferIn, .transferOut:
            let incoming = item.kind == .transferIn
            let network = item.party.name.split(separator: " ").first.map(String.init)?.lowercased()
            if !incoming, item.party.nearAccount == nil, let network, Self.walletNetworks.contains(network), item.party.name.contains(" wallet ") {
                badge = .source(DepositSource(tokenId: ["tron", "bnb"].contains(network) ? "usdt" : "usdc", chainId: network, group: .dollars))
            } else {
                badge = .person(name: item.party.name, photo: item.party.photoUrl.flatMap(URL.init(string:)), incoming: incoming)
            }
            subtitle = Self.join(date, item.party.nearAccount.map(Self.readable))
            dollars = nil
            category = incoming ? "Received" : "Sent"
            steps = [Step(title: incoming ? "Received from \(item.party.name)" : "Sent to \(item.party.name)", detail: Self.time(date), done: true)]
            facts = [("Status", statusText), ("Amount", item.usd.map { "$" + $0 } ?? ""), (incoming ? "From" : "To", item.party.nearAccount ?? item.party.name), ("Reference", item.refId)]
        case .refused:
            badge = item.agent.map { .agent(AgentApp.named($0.name)) } ?? .bank(name: item.party.name, logoKey: bank?.logoKey)
            let reason = Self.reason(item.reason)
            subtitle = Self.join(date, reason)
            dollars = nil
            category = "Refused"
            steps = [
                Step(title: "\(item.agent?.name ?? "An agent") asked to pay \(item.party.name)", detail: Self.time(date), done: true),
                Step(title: "Refused: \(reason)", detail: "Nothing left your balance", done: false),
            ]
            facts = [("Status", "Refused"), ("Asked for", item.headline), ("Why", reason), ("Agent", item.agent?.name ?? ""), ("Reference", item.refId)]
        case .payout, .unknown:
            badge = item.agent.map { .agent(AgentApp.named($0.name)) } ?? .bank(name: item.party.name, logoKey: bank?.logoKey)
            let notStarted = item.reason == "not_started"
            subtitle = notStarted
                ? Self.join(date, "Didn't start, nothing moved")
                : outcome == .refunded
                ? Self.join(date, "Not paid, refunded to you")
                : Self.join(date, provider, bank?.name, item.seconds.map { "\($0)s" })
            dollars = outcome == .refunded || notStarted ? nil : item.usd.map { "$" + $0 }
            category = "Cash out"
            steps = notStarted
                ? [Step(title: "Didn't start", detail: "Nothing left your balance", done: false)]
                : Self.payoutSteps(outcome, at: date, seconds: item.seconds, bank: bank?.name, provider: provider ?? "the provider")
            facts = [
                ("Status", statusText),
                ("They receive", item.headline),
                ("From your balance", notStarted ? "Nothing moved" : item.usd.map { "$" + $0 } ?? ""),
                ("Paid out by", provider ?? ""),
                ("Bank", bank?.name ?? item.party.institution ?? ""),
                ("Account", item.party.accountLast4.map { "•••• " + $0 } ?? ""),
                ("Agent", item.agent?.name ?? ""),
                ("Reference", item.refId),
            ]
        }
    }

    /// Networks a send to an outside wallet can name ("Base wallet 0x12ab...9f3c"), each with its logo in the app.
    static let walletNetworks: Set<String> = ["solana", "base", "tron", "bnb", "arbitrum", "ethereum", "polygon", "optimism"]

    private static func outcome(of stage: PayoutState) -> Outcome {
        switch stage {
        case .settled: .done
        case .refunded: .refunded
        case .refused: .refused
        case .failed, .expired: .failed
        default: .moving
        }
    }

    /// A deposit the API calls refunded did not come back to the vault or the bank, so it reads as not received.
    private static func outcome(of item: ActivityItem) -> Outcome {
        switch item.status {
        case "paid", "received", "sent": .done
        case "refunded": item.kind == .deposit ? .failed : .refunded
        case "refused": .refused
        case "failed", "expired": .failed
        default: .moving
        }
    }

    private static func status(_ outcome: Outcome, kind: ActivityItem.Kind = .payout) -> (String, Color) {
        switch outcome {
        case .done: (kind == .deposit || kind == .transferIn ? "Received" : kind == .transferOut ? "Sent" : "Paid", Theme.confirmed)
        case .moving: (kind == .deposit ? "Arriving" : "Sending", Theme.textSecondary)
        case .refunded: ("Refunded", Theme.textSecondary)
        case .refused: ("Refused", Theme.warning)
        case .failed: kind == .deposit ? (DepositFailure.notReceived, Theme.warning) : ("Failed", Theme.danger)
        }
    }

    private static func payoutSteps(_ outcome: Outcome, at date: Date, seconds: Int?, bank: String?, provider: String) -> [Step] {
        let left = Step(title: "Left your balance", detail: time(date), done: true)
        let landed = time(date.addingTimeInterval(Double(seconds ?? 0)))
        switch outcome {
        case .done: return [left, Step(title: "Paid into \(bank ?? "the account") by \(provider)", detail: landed, done: true)]
        case .refunded: return [left, Step(title: "The bank payment didn't go through", detail: "\(provider) couldn't pay. Nothing reached the account.", done: false), Step(title: "Back in your balance", detail: "Refunded in full", done: true)]
        case .failed: return [left, Step(title: "\(provider) couldn't pay", detail: landed, done: false)]
        case .refused: return [Step(title: "Refused", detail: "Nothing left your balance", done: false)]
        case .moving: return [left, Step(title: "Paying out with \(provider)", detail: MoneyTiming.usual, done: false)]
        }
    }

    private static func reason(_ code: String?) -> String {
        switch code {
        case "over_daily_cap": "over daily cap"
        case "over_per_payout_cap": "over per-payout cap"
        case "corridor_not_allowed": "country not allowed"
        case "not_saved_account": "not a saved account"
        case "provider_failed": "provider failed"
        case "expired": "expired"
        default: "over your limits"
        }
    }

    static func time(_ date: Date) -> String {
        date.formatted(.dateTime.month(.abbreviated).day().hour().minute())
    }

    /// A NEAR implicit account is 64 hex characters, which wraps over two lines. "c1df22…f924" is enough to tell it apart.
    static func readable(_ name: String) -> String {
        guard name.count == 64, name.allSatisfy(\.isHexDigit) else { return name }
        return "\(name.prefix(6))…\(name.suffix(4))"
    }

    private static func join(_ date: Date, _ parts: String?...) -> String {
        ([date.formatted(date: .omitted, time: .shortened)] + parts.compactMap { $0 }.filter { !$0.isEmpty }).joined(separator: " · ")
    }
}

extension AgentApp {
    static func named(_ name: String) -> AgentApp {
        let lower = name.lowercased()
        if lower.contains("claude") { return .claude }
        if lower.contains("chatgpt") || lower.contains("codex") || lower.contains("openai") { return .openai }
        if lower.contains("cursor") { return .cursor }
        return .other
    }
}

/// The leading mark of a row: the bank's logo, the agent's logo, the person's photo, or the coin with its network.
/// While the money is still on its way, a ring turns around it.
struct ActivityBadgeView: View {
    let badge: ActivityLine.Badge
    var size: CGFloat = 44
    var moving = false

    var body: some View {
        mark
            .padding(moving ? 4 : 0)
            .overlay { if moving { SpinningRing() } }
    }

    @ViewBuilder
    private var mark: some View {
        switch badge {
        case .bank(let name, let logoKey):
            InstitutionLogo(logoKey: logoKey, name: name, size: size * 0.82)
                .frame(width: size, height: size)
        case .agent(let app):
            AgentLogo(app: app, size: size)
        case .source(let source):
            SourceBadge(source: source, size: size * 0.9, ring: Theme.surface)
                .frame(width: size, height: size)
        case .nigerianBank:
            NigeriaFlag(size: size)
        case .incoming:
            Icon("arrow.down", size: size * 0.4)
                .foregroundStyle(Theme.confirmed)
                .frame(width: size, height: size)
                .background(Theme.surfaceRaised, in: Circle())
        case .person(let name, let photo, let incoming):
            PersonAvatar(name: name, photoURL: photo, size: size)
                .overlay(alignment: .bottomTrailing) {
                    Icon(incoming ? "arrow.down" : "arrow.up", size: size * 0.22)
                        .foregroundStyle(incoming ? Theme.confirmed : Theme.textPrimary)
                        .frame(width: size * 0.4, height: size * 0.4)
                        .background(Theme.surfaceRaised, in: Circle())
                        .overlay(Circle().strokeBorder(Theme.surface, lineWidth: 2))
                        .offset(x: 3, y: 3)
                }
        }
    }
}

/// One row as App Design v5 draws it: mark, two lines on the left, amount over "$50.00 · Paid" on the right.
struct ActivityCell: View {
    let line: ActivityLine
    var boxed = true
    /// One line each for the name and the detail, as on Home, where four rows have to fit.
    var compact = false

    var body: some View {
        HStack(spacing: 14) {
            ActivityBadgeView(badge: line.badge, moving: line.outcome == .moving)
            VStack(alignment: .leading, spacing: 4) {
                Text(line.title).font(.system(size: 16, weight: .medium)).lineLimit(compact ? 1 : 2)
                Text(line.subtitle).font(.system(size: 13)).foregroundStyle(Theme.textSecondary).lineLimit(compact ? 1 : 2)
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 4) {
                Text(line.amount)
                    .font(.system(size: 16, weight: .medium))
                    .monospacedDigit()
                    .strikethrough(line.outcome == .refused, color: Theme.textTertiary)
                    .foregroundStyle(line.outcome == .refused ? Theme.textTertiary : Theme.textPrimary)
                HStack(spacing: 0) {
                    if let dollars = line.dollars {
                        Text(dollars + " · ").foregroundStyle(Theme.textTertiary)
                    }
                    Text(line.statusText).foregroundStyle(line.statusColor)
                }
                .font(.system(size: 13))
                .monospacedDigit()
            }
            .layoutPriority(1)
        }
        .foregroundStyle(Theme.textPrimary)
        .padding(.horizontal, 16)
        .padding(.vertical, 14)
        .frame(minHeight: 74)
        .background(boxed ? Theme.surface : .clear, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .contentShape(RoundedRectangle(cornerRadius: 20))
        .accessibilityElement(children: .combine)
    }
}

/// A white arc turning around a mark: the money is on its way.
struct SpinningRing: View {
    // The angle comes from the clock, not from an animation started on appear: a repeating animation started that way
    // froze whenever the list around it animated or redrew, which left a still ring on Home.
    var body: some View {
        TimelineView(.animation) { context in
            let turn = context.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 1)
            Circle()
                .trim(from: 0, to: 0.7)
                .stroke(Theme.textPrimary, style: StrokeStyle(lineWidth: 2.5, lineCap: .round))
                .rotationEffect(.degrees(turn * 360))
        }
        .accessibilityLabel("On its way")
    }
}
