import SwiftUI

/// Earn, fliq's own design (17 Dec 2026): the Earn balance ticking up by the second, then all of the person's
/// dollars as one bar to split between spending and earning by dragging, what that adds up to, and the lender.
struct EarnView: View {
    @State var model: EarnModel
    var onMoved: () -> Void = {}
    @State private var delta: Double = 0
    @State private var confirming: EarnMoveModel?
    @State private var moving: EarnMoveTarget?
    @State private var explains = false
    @State private var shown = false
    @AppStorage("home.hidesBalance") private var hidesBalance = false

    var body: some View {
        ScrollView {
            VStack(spacing: 0) {
                hero.padding(.top, 18)
                if let overview, let spendable {
                    split(overview, spendable: spendable).padding(.top, 54).earnRise(shown, order: 2)
                    addsUp(overview).padding(.top, 26).earnRise(shown, order: 3)
                    lender.padding(.top, 14).earnRise(shown, order: 4)
                } else if !model.failed {
                    EarnPlaceholder(width: nil, height: 120, radius: 20).padding(.top, 54)
                    EarnPlaceholder(width: nil, height: 76, radius: 20).padding(.top, 26)
                }
                howItWorks.padding(.top, 14).earnRise(shown, order: 5)
                Text("Your dollars are lent on Solana lending markets. Rates move during the day, returns are not guaranteed, and taking money out depends on what the market has free.")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.textTertiary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 4)
                    .padding(.top, 14)
                    .padding(.bottom, confirming == nil ? 40 : 260)
            }
        }
        .scrollIndicators(.hidden)
        .refreshable { await model.load() }
        .overlay(alignment: .bottom) {
            if let confirming {
                EarnConfirmCard(move: confirming, onCancel: cancel, onExact: exact)
                    .padding(.horizontal, 8)
                    .padding(.bottom, 8)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(.spring(response: 0.45, dampingFraction: 0.86), value: confirming == nil)
        .fliqScreen("Earn")
        .task {
            await model.load()
            shown = model.overview != nil
        }
        .onChange(of: model.overview != nil) { _, has in shown = has }
        .onChange(of: confirming?.stage) { _, stage in if stage == .done { settle() } }
        .sheet(item: $moving) { target in
            EarnMoveView(
                model: {
                    let move = EarnMoveModel(
                        product: target.product, direction: target.direction, api: model.api, dollar: model.dollar, transfers: model.transfers
                    )
                    move.choices = target.direction == .out ? model.withMoney : model.products
                    return move
                }(),
                onClose: { moving = nil },
                onMoved: {
                    onMoved()
                    Task { await model.load() }
                }
            )
            .presentationDetents([.large])
            .presentationDragIndicator(.visible)
            .presentationCornerRadius(32)
            .presentationBackground(Color(hex: 0x161616))
        }
        .sheet(isPresented: $explains) {
            EarnHowItWorks()
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
                .presentationCornerRadius(32)
                .presentationBackground(Color(hex: 0x161616))
        }
    }

    private var overview: EarnOverview? { model.overview }
    private var spendable: Double? { model.spendable.map { Double($0.baseUnits) / Double(TokenAmount.base) } }
    private var earning: Double { Double((overview?.balance ?? .zero).baseUnits) / Double(TokenAmount.base) }

    private var hero: some View {
        VStack(spacing: 12) {
            if let overview {
                EarnLiveBalance(balance: overview.balance, apy: Double(overview.apy) ?? 0, since: model.loadedAt, hidden: hidesBalance)
                    .earnRise(shown, order: 0)
                    .accessibilityIdentifier("earn.balance")
                HStack(spacing: 8) {
                    EarnRatePill(apy: overview.hasMoney ? overview.apy : (model.preferred?.apy ?? "0"))
                    Text(subline(overview))
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.textSecondary)
                }
                .earnRise(shown, order: 1)
            } else if model.failed {
                Text("We couldn't load Earn just now. Pull down to try again.")
                    .font(.system(size: 15))
                    .foregroundStyle(Theme.textSecondary)
                    .multilineTextAlignment(.center)
                    .padding(.top, 10)
            } else {
                EarnPlaceholder(width: 170, height: 52)
                EarnPlaceholder(width: 200, height: 28, radius: 14)
            }
        }
        .frame(maxWidth: .infinity)
    }

    private func subline(_ overview: EarnOverview) -> String {
        if hidesBalance { return "a year" }
        let earned = TokenAmount(decimalString: overview.earnedUsd) ?? .zero
        guard overview.hasMoney, earned >= TokenAmount(decimalString: "0.01") ?? .zero else { return "a year, paid every second" }
        return "+$\(Money.dollars(earned)) so far"
    }

    private func split(_ overview: EarnOverview, spendable: Double) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            EarnSplit(
                spendable: spendable,
                earning: earning,
                maxOut: Double((model.largestHolding?.balance ?? .zero).baseUnits) / Double(TokenAmount.base),
                delta: $delta,
                enabled: overview.enabled && confirming == nil && (spendable > 0 || earning > 0),
                onRelease: release
            )
            ZStack {
                if delta != 0 {
                    EarnMoveBubble(delta: delta).transition(.scale(scale: 0.7).combined(with: .opacity))
                } else {
                    Text(hint(spendable: spendable))
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.textTertiary)
                        .multilineTextAlignment(.center)
                        .transition(.opacity)
                }
            }
            .frame(maxWidth: .infinity, minHeight: 34)
            .animation(.spring(response: 0.35, dampingFraction: 0.75), value: delta == 0)
        }
    }

    private func hint(spendable: Double) -> String {
        if spendable == 0, earning == 0 { return "Add money to your balance, then slide some here to earn." }
        return earning == 0 ? "Slide left to put some of your balance to work" : "Slide to move money either way"
    }

    @ViewBuilder private func addsUp(_ overview: EarnOverview) -> some View {
        let principal = earning + delta
        let sample = principal <= 0
        VStack(alignment: .leading, spacing: 10) {
            Text(sample ? "Your whole balance would earn" : "What it adds up to")
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Theme.textSecondary)
                .padding(.horizontal, 4)
                .contentTransition(.interpolate)
            EarnAddsUp(
                principal: sample ? (spendable ?? 0) : principal,
                apy: delta > 0 || !overview.hasMoney ? (model.preferred?.rate ?? 0) : (Double(overview.apy) ?? 0)
            )
        }
        .animation(.snappy, value: sample)
    }

    /// Where new money goes. fliq picks the best rate, and the person can choose another.
    private var lender: some View {
        Menu {
            ForEach(model.products) { product in
                Button {
                    model.preferredId = product.id
                } label: {
                    Text(product.name)
                    Text("\(EarnRate.percent(product.apy)) a year" + (product.balance > .zero ? ", $\(Money.dollars(product.balance)) in it" : ""))
                }
            }
        } label: {
            HStack(spacing: 14) {
                if let preferred = model.preferred {
                    EarnProductLogo(id: preferred.id, size: 40)
                        .id(preferred.id)
                        .transition(.scale.combined(with: .opacity))
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Lent on \(preferred.name)").font(.system(size: 16, weight: .semibold)).foregroundStyle(Theme.textPrimary)
                        Text(model.preferredId == nil ? "Best rate today, \(EarnRate.percent(preferred.apy))" : "\(EarnRate.percent(preferred.apy)) a year, your pick")
                            .font(.system(size: 13))
                            .foregroundStyle(Theme.textSecondary)
                    }
                }
                Spacer()
                Text("Change").font(.system(size: 14, weight: .medium)).foregroundStyle(Theme.textSecondary)
            }
            .padding(16)
            .fliqGlass(RoundedRectangle(cornerRadius: 22, style: .continuous))
            .contentShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
            .animation(.spring(response: 0.4, dampingFraction: 0.8), value: model.preferred?.id)
        }
        .disabled(confirming != nil)
        .accessibilityIdentifier("earn.lender")
    }

    private var howItWorks: some View {
        Button { explains = true } label: {
            HStack(spacing: 14) {
                Icon("questionmark.circle", size: 18)
                    .foregroundStyle(Theme.textPrimary)
                    .frame(width: 40, height: 40)
                    .background(Theme.surfaceRaised, in: Circle())
                Text("How Earn works").font(.system(size: 16, weight: .semibold)).foregroundStyle(Theme.textPrimary)
                Spacer()
                Icon("chevron.right", size: 13).foregroundStyle(Theme.textTertiary)
            }
            .padding(16)
            .fliqGlass(RoundedRectangle(cornerRadius: 22, style: .continuous))
            .contentShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
        }
        .buttonStyle(.pressable(scale: 0.98))
        .accessibilityIdentifier("earn.how")
    }

    /// Letting go of the handle: ready the move and slide the confirm card up.
    private func release() {
        guard delta != 0 else { return }
        let into = delta > 0
        guard let product = into ? model.preferred : model.largestHolding else { return }
        let move = EarnMoveModel(product: product, direction: into ? .in : .out, api: model.api, dollar: model.dollar, transfers: model.transfers)
        _ = move.type(String(format: "%.2f", abs(delta)))
        if !into, abs(delta) >= Double(product.balance.baseUnits) / Double(TokenAmount.base) - 0.005 { move.useAll() }
        confirming = move
        Task { await move.loadAvailable() }
    }

    private func cancel() {
        confirming = nil
        withAnimation(.spring(response: 0.5, dampingFraction: 0.75)) { delta = 0 }
    }

    private func exact() {
        guard let confirming else { return }
        let target = EarnMoveTarget(product: confirming.product, direction: confirming.direction)
        cancel()
        moving = target
    }

    /// Done: hold the tick a moment, then the real figures replace the preview in one motion.
    private func settle() {
        onMoved()
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(1300))
            await model.load()
            withAnimation(.spring(response: 0.5, dampingFraction: 0.8)) {
                delta = 0
                confirming = nil
            }
        }
    }
}

struct EarnMoveTarget: Hashable, Identifiable {
    let product: EarnProduct
    let direction: EarnDirection
    var id: String { product.id + direction.rawValue }
}

extension EarnDirection: Identifiable {
    var id: String { rawValue }
}

/// Dollars bright, cents dimmed, the way a balance reads at a glance.
struct DimmedCents: View {
    let text: String
    let size: CGFloat

    var body: some View {
        let full = text.contains(".") || text == HomeView.hiddenAmount ? text : text + ".00"
        let dot = full.firstIndex(of: ".") ?? full.endIndex
        Group {
            if text == HomeView.hiddenAmount {
                Text(text).foregroundStyle(Theme.textPrimary)
            } else {
                Text("$" + full[..<dot]).foregroundStyle(Theme.textPrimary) + Text(full[dot...]).foregroundStyle(Theme.textTertiary)
            }
        }
        .font(.system(size: size, weight: .bold))
        .monospacedDigit()
        .lineLimit(1)
        .minimumScaleFactor(0.6)
        .contentTransition(.numericText())
    }
}

/// A simple mark for each lender, in its own colours, so the list reads at a glance.
struct EarnProductLogo: View {
    let id: String
    let size: CGFloat

    var body: some View {
        Group {
            switch id {
            case "kamino":
                RoundedRectangle(cornerRadius: size * 0.28, style: .continuous)
                    .fill(Color(hex: 0x13244A))
                    .overlay(Text("k").font(.system(size: size * 0.56, weight: .heavy, design: .rounded)).foregroundStyle(Color(hex: 0xC9E7FF)))
            case "jupiter":
                Circle()
                    .fill(Color(hex: 0x10151C))
                    .overlay(
                        Circle()
                            .strokeBorder(
                                AngularGradient(colors: [Color(hex: 0xC7F284), Color(hex: 0x00BEF0), Color(hex: 0xC7F284)], center: .center),
                                lineWidth: size * 0.14
                            )
                            .padding(size * 0.14)
                    )
            default:
                Circle().fill(Theme.surfaceRaised)
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

/// Plain words on what happens to the dollars, after the explainers in Coinbase and Revolut.
struct EarnHowItWorks: View {
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Text("How Earn works").font(.system(size: 24, weight: .bold))
                point("arrow.down.circle", "You choose where", "Your dollars are lent on Kamino or Jupiter Lend, the largest lending markets on Solana. Borrowers pay interest, and it comes to you.")
                point("chart.line.uptrend.xyaxis", "Interest every second", "Your Earn balance grows all the time. The rate moves with how much people borrow, so it changes during the day.")
                point("arrow.uturn.backward.circle", "Take it out anytime", "Withdraw whenever you like. It lands back in your balance in seconds. fliq pays the network fees.")
                point("exclamationmark.shield", "What to know", "Returns are not guaranteed. Lending protocols are audited, but they are software and carry risk. Only put in what you're happy to lend.")
            }
            .padding(24)
            .padding(.top, 8)
        }
    }

    private func point(_ icon: String, _ title: String, _ text: String) -> some View {
        HStack(alignment: .top, spacing: 14) {
            Icon(icon, size: 22).foregroundStyle(Theme.textPrimary).frame(width: 28)
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(.system(size: 17, weight: .semibold))
                Text(text).font(.system(size: 15)).foregroundStyle(Theme.textSecondary).fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

/// What is moving while the handle is held: green into Earn, grey back out.
private struct EarnMoveBubble: View {
    let delta: Double

    var body: some View {
        let into = delta > 0
        HStack(spacing: 6) {
            Text((into ? "+" : "−") + "$" + Money.grouped(abs(delta), decimals: 2))
                .monospacedDigit()
                .contentTransition(.numericText(value: delta))
            Text(into ? "to Earn" : "to your balance").fontWeight(.regular).opacity(0.75)
        }
        .font(.system(size: 15, weight: .semibold))
        .foregroundStyle(into ? Color.black : Theme.textPrimary)
        .padding(.horizontal, 14)
        .frame(height: 34)
        .background(into ? Theme.confirmed : Theme.surfaceRaised, in: Capsule())
        .animation(.snappy(duration: 0.18), value: delta)
    }
}
