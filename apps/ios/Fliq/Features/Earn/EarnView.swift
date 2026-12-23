import SwiftUI

/// Earn (17 Dec 2026): one job per screen, the shape the best savings screens share. This one only shows what is
/// in Earn, its rate, and the way in and out. The amount has its own screen (`EarnMoveView`).
struct EarnView: View {
    @State var model: EarnModel
    /// Opens the ways to add dollars to fliq, for someone with nothing to put in yet.
    var onAddMoney: () -> Void = {}
    var onMoved: () -> Void = {}
    /// What the screen shows. It waits for the sheet to close before taking new figures, so the balance is seen rolling.
    @State private var figures: EarnOverview?
    @State private var figuresAt = Date()
    @State private var moving: EarnMoveModel?
    @State private var explains = false
    @State private var shown = false
    @AppStorage("home.hidesBalance") private var hidesBalance = false

    @Environment(AppEnvironment.self) private var environment

    var body: some View {
        ScrollView {
            VStack(spacing: 0) {
                if figures != nil, !isOpen {
                    EarnNotOpen()
                } else if let figures {
                    hero(figures).padding(.top, 48)
                    actions(figures).padding(.top, 36).earnRise(shown, order: 2)
                    EarnSimulator(apy: Double(figures.hasMoney ? figures.apy : (figures.bestApy ?? "0")) ?? 0)
                        .padding(.top, 28)
                        .earnRise(shown, order: 3)
                    lenders(figures).padding(.top, 32)
                } else if model.failed {
                    Text("We couldn't load Earn just now. Pull down to try again.")
                        .font(.system(size: 15))
                        .foregroundStyle(Theme.textSecondary)
                        .multilineTextAlignment(.center)
                        .padding(.top, 80)
                } else {
                    loading.padding(.top, 48)
                }
            }
            .frame(maxWidth: .infinity)
        }
        .scrollIndicators(.hidden)
        .minimizesTabBar(environment)
        .scrollBounceBehavior(.basedOnSize)
        .safeAreaInset(edge: .bottom) {
            if isOpen {
                Text("Rates change daily. Lending carries risk.")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.textTertiary)
                    .padding(.bottom, 8)
                    .earnRise(shown, order: 5)
            }
        }
        .refreshable { await reload() }
        .fliqScreen("Earn")
        .toolbar {
            if isOpen {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { explains = true } label: { Icon("questionmark.circle", size: 20).foregroundStyle(Theme.textSecondary) }
                        .accessibilityLabel("How Earn works")
                        .accessibilityIdentifier("earn.how")
                }
            }
        }
        .onAppear { if figures == nil { sync() } }
        .task { await reload() }
        .sheet(item: $moving, onDismiss: {
            sync()
            Task { await reload() }
        }) { move in
            EarnMoveView(model: move, onClose: { moving = nil }, onMoved: {
                Task { await model.load() }
                onMoved()
            })
            .presentationDetents([.large])
            .presentationCornerRadius(32)
            .presentationBackground(Theme.sheet)
        }
        .sheet(isPresented: $explains) {
            EarnHowItWorks()
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
                .presentationCornerRadius(32)
                .presentationBackground(Theme.sheet)
        }
    }

    private func hero(_ figures: EarnOverview) -> some View {
        let earned = TokenAmount(decimalString: figures.earnedUsd) ?? .zero
        let showsEarned = !hidesBalance && earned >= TokenAmount(baseUnits: 10_000)
        return VStack(spacing: 14) {
            EarnLiveBalance(balance: figures.balance, apy: Double(figures.apy) ?? 0, since: figuresAt, hidden: hidesBalance)
                .accessibilityIdentifier("earn.balance")
                .earnRise(shown, order: 0)
            HStack(spacing: 10) {
                EarnRatePill(apy: figures.hasMoney ? figures.apy : (figures.bestApy ?? "0"))
                if showsEarned {
                    Text("+$\(Money.dollars(earned)) earned")
                        .font(.system(size: 14))
                        .monospacedDigit()
                        .foregroundStyle(Theme.textSecondary)
                }
            }
            .earnRise(shown, order: 1)
        }
    }

    @ViewBuilder
    private func actions(_ figures: EarnOverview) -> some View {
        HStack(spacing: 10) {
            if figures.hasMoney {
                button("Withdraw", primary: false) { open(.out) }.accessibilityIdentifier("earn.withdraw")
                button("Add", primary: true) { open(.in) }.disabled(!figures.enabled).accessibilityIdentifier("earn.add")
            } else {
                button(hasNothingToAdd ? "Add money to start" : "Start earning", primary: true) { open(.in) }
                    .disabled(!figures.enabled)
                    .accessibilityIdentifier("earn.add")
            }
        }
    }

    private func button(_ title: String, primary: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(primary ? Theme.onInverse : Theme.textPrimary)
                .frame(maxWidth: .infinity, minHeight: 54)
                .background { if !primary { Capsule().fill(Theme.surfaceRaised) } }
                .modifier(PrimaryFillIf(on: primary, shape: Capsule()))
        }
        .buttonStyle(.pressable(scale: 0.97))
    }

    /// Every lender on show, best rate first. Tapping one opens the amount with it already picked.
    private func lenders(_ figures: EarnOverview) -> some View {
        VStack(spacing: 0) {
            ForEach(Array(figures.products.sorted { $0.rate > $1.rate }.enumerated()), id: \.element.id) { index, product in
                Button { open(.in, product) } label: {
                    HStack(spacing: 14) {
                        EarnProductLogo(id: product.id, size: 40)
                        Text(product.name).font(.system(size: 17, weight: .medium)).foregroundStyle(Theme.textPrimary)
                        Spacer(minLength: 8)
                        VStack(alignment: .trailing, spacing: 2) {
                            HStack(spacing: 0) {
                                EarnOdometer(text: EarnRate.percent(product.apy).replacingOccurrences(of: "%", with: ""), size: 17)
                                Text("%").font(.system(size: 17, weight: .semibold)).foregroundStyle(Theme.textPrimary)
                            }
                            if product.balance > .zero {
                                Text(hidesBalance ? HomeView.hiddenAmount : "$" + Money.dollars(product.balance))
                                    .font(.system(size: 14))
                                    .monospacedDigit()
                                    .foregroundStyle(Theme.textSecondary)
                            }
                        }
                    }
                    .frame(minHeight: 68)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.pressable(scale: 0.98))
                .disabled(!figures.enabled)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("earn.lender.\(product.id)")
                .earnRise(shown, order: 4 + index)
            }
        }
    }

    private var loading: some View {
        VStack(spacing: 14) {
            EarnPlaceholder(width: 180, height: 60)
            EarnPlaceholder(width: 120, height: 28, radius: 14)
            EarnPlaceholder(width: nil, height: 54, radius: 27).padding(.top, 22)
        }
    }

    // MARK: State

    /// Money already in always has its way out, even once Earn is closed to the account.
    private var isOpen: Bool { figures.map { $0.enabled || $0.hasMoney } ?? false }

    private var hasNothingToAdd: Bool { model.spendable.map { $0 < TokenAmount(baseUnits: 10_000) } ?? false }

    private func open(_ direction: EarnDirection, _ picked: EarnProduct? = nil) {
        if direction == .in, hasNothingToAdd { return onAddMoney() }
        moving = model.move(direction, product: picked)
    }

    private func reload() async {
        await model.load()
        if moving == nil { sync() }
    }

    private func sync() {
        guard let fresh = model.overview else { return }
        withAnimation(.snappy(duration: 0.6)) {
            figures = fresh
            figuresAt = model.loadedAt
        }
        shown = true
    }
}

/// Earn for an account it isn't open to. It says only that, with no rates to tempt anyone.
struct EarnNotOpen: View {
    var body: some View {
        VStack(spacing: 8) {
            CoinScene(still: 4) { context, size, t in
                CoinStacks(size: size, radius: 26).coins(at: t).forEach { $0.draw(in: context) }
            }
            .frame(width: 194, height: 150)
            Text("Earn isn't open for your account yet")
                .font(.system(size: 20, weight: .semibold))
                .foregroundStyle(Theme.textPrimary)
                .padding(.top, 20)
            Text("Your dollars stay in your balance, ready to send anytime.")
                .font(.system(size: 15))
                .foregroundStyle(Theme.textSecondary)
        }
        .multilineTextAlignment(.center)
        .padding(.horizontal, 24)
        .padding(.top, 120)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("earn.notOpen")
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
