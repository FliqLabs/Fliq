import SwiftUI

/// Earn, laid out like the wallets people already know: the Earn balance and its rate up top, what it has earned,
/// then each product with its live rate. Deposit and Withdraw sit at the bottom, in reach of a thumb.
struct EarnView: View {
    @State var model: EarnModel
    var onMoved: () -> Void = {}
    @State private var choosing: EarnDirection?
    @State private var moving: EarnMoveTarget?
    @State private var explains = false
    @AppStorage("home.hidesBalance") private var hidesBalance = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                balance.padding(.top, 8)
                tiles.padding(.top, 24)
                Text("Products")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Theme.textSecondary)
                    .padding(.top, 32)
                    .padding(.bottom, 12)
                products
                Text("Rates change with how much is borrowed, and returns are not guaranteed. Your dollars stay yours: take them out whenever you like.")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.textTertiary)
                    .padding(.top, 16)
                    .padding(.bottom, 120)
            }
        }
        .scrollIndicators(.hidden)
        .refreshable { await model.load() }
        .overlay(alignment: .bottom) { bar }
        .fliqScreen("Earn")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button { explains = true } label: { IconLabel("How it works", icon: "questionmark") }
                    .accessibilityIdentifier("earn.how")
            }
        }
        .task { await model.load() }
        .sheet(item: $choosing) { direction in
            EarnChooseSheet(direction: direction, products: direction == .out ? model.withMoney : model.products) { product in
                choosing = nil
                moving = EarnMoveTarget(product: product, direction: direction)
            }
            .fittedSheet()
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
        .navigationDestination(item: $moving) { target in
            EarnMoveView(
                model: EarnMoveModel(
                    product: target.product, direction: target.direction, api: model.api, dollar: model.dollar, transfers: model.transfers
                )
            ) {
                moving = nil
                onMoved()
                Task { await model.load() }
            }
        }
    }

    private var overview: EarnOverview? { model.overview }

    private var balance: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Text("Balance")
                if let overview, overview.hasMoney {
                    Text("·")
                    Text("\(EarnRate.percent(overview.apy)) APY").foregroundStyle(Theme.confirmed)
                }
            }
            .font(.system(size: 15))
            .foregroundStyle(Theme.textSecondary)
            DimmedCents(text: hidesBalance ? HomeView.hiddenAmount : Money.dollars(overview?.balance ?? .zero), size: 48)
                .redacted(reason: overview == nil ? .placeholder : [])
                .accessibilityIdentifier("earn.balance")
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var tiles: some View {
        HStack(spacing: 12) {
            tile("Earned so far", icon: "sparkles", value: overview?.earnedUsd)
            tile("Per day", icon: "calendar", value: overview?.perDayUsd)
        }
    }

    private func tile(_ title: String, icon: String, value: String?) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            IconLabel(title, icon: icon)
                .font(.system(size: 14, weight: .medium))
                .foregroundStyle(Theme.textSecondary)
            DimmedCents(
                text: hidesBalance ? HomeView.hiddenAmount : Money.dollars(value.flatMap(TokenAmount.init(decimalString:)) ?? .zero),
                size: 22
            )
            .redacted(reason: value == nil ? .placeholder : [])
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .fliqGlass(RoundedRectangle(cornerRadius: 24, style: .continuous))
    }

    @ViewBuilder private var products: some View {
        if model.failed {
            Text("We couldn't load the rates just now. Pull down to try again.")
                .font(.system(size: 15))
                .foregroundStyle(Theme.textSecondary)
                .padding(18)
                .frame(maxWidth: .infinity, alignment: .leading)
                .fliqGlass(RoundedRectangle(cornerRadius: 24, style: .continuous))
        } else if overview == nil {
            ForEach(0..<2, id: \.self) { _ in
                RoundedRectangle(cornerRadius: 24, style: .continuous).fill(Theme.surface).frame(height: 120)
            }
            .padding(.bottom, 12)
        } else {
            VStack(spacing: 12) {
                ForEach(model.products) { product in
                    Button { moving = EarnMoveTarget(product: product, direction: .in) } label: {
                        EarnProductCard(product: product, hidesBalance: hidesBalance)
                    }
                    .buttonStyle(.pressable(scale: 0.98))
                    .accessibilityIdentifier("earn.product.\(product.id)")
                }
            }
        }
    }

    private var bar: some View {
        HStack(spacing: 0) {
            Button { start(.in) } label: { IconLabel("Deposit", icon: "plus").frame(maxWidth: .infinity, minHeight: 56) }
                .accessibilityIdentifier("earn.deposit")
            Rectangle().fill(Color.white.opacity(0.12)).frame(width: 1, height: 24)
            Button { start(.out) } label: { IconLabel("Withdraw", icon: "arrow.up").frame(maxWidth: .infinity, minHeight: 56) }
                .disabled(model.withMoney.isEmpty)
                .opacity(model.withMoney.isEmpty ? 0.4 : 1)
                .accessibilityIdentifier("earn.withdraw")
        }
        .font(.system(size: 16, weight: .semibold))
        .foregroundStyle(Theme.textPrimary)
        .fliqGlass(Capsule(), interactive: true)
        .padding(.horizontal, 8)
        .padding(.bottom, 8)
        .disabled(overview?.enabled != true)
    }

    /// One product skips the choice and goes straight to the amount, the way Plasma does it.
    private func start(_ direction: EarnDirection) {
        let options = direction == .out ? model.withMoney : model.products
        if options.count == 1, let only = options.first {
            moving = EarnMoveTarget(product: only, direction: direction)
        } else if !options.isEmpty {
            choosing = direction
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

/// A product: who lends it, its live rate, and what is in it.
struct EarnProductCard: View {
    let product: EarnProduct
    var hidesBalance = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 14) {
                EarnProductLogo(id: product.id, size: 48)
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 6) {
                        Text(product.name).foregroundStyle(Theme.textSecondary)
                        Text("·").foregroundStyle(Theme.textTertiary)
                        Text("\(EarnRate.percent(product.apy)) APY")
                            .fontWeight(.semibold)
                            .foregroundStyle(Theme.confirmed)
                    }
                    .font(.system(size: 14))
                    Text("Flexible interest")
                        .font(.system(size: 18, weight: .semibold))
                        .foregroundStyle(Theme.textPrimary)
                }
                Spacer(minLength: 0)
                Image("TokenUSDC")
                    .resizable()
                    .frame(width: 28, height: 28)
                    .accessibilityHidden(true)
            }
            Text(product.description)
                .font(.system(size: 14))
                .foregroundStyle(Theme.textSecondary)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
            if product.balance > .zero {
                HStack {
                    Text("In \(product.name)").foregroundStyle(Theme.textSecondary)
                    Spacer()
                    Text(hidesBalance ? HomeView.hiddenAmount : "$" + Money.dollars(product.balance))
                        .fontWeight(.semibold)
                        .foregroundStyle(Theme.textPrimary)
                        .monospacedDigit()
                }
                .font(.system(size: 15))
                .padding(.top, 2)
            }
            if product.hasRewards {
                Text("Includes \(EarnRate.percent(product.rewardsApy)) in rewards")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.textTertiary)
            }
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .fliqGlass(RoundedRectangle(cornerRadius: 24, style: .continuous))
        .contentShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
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

/// Which product to put dollars in, or take them from.
struct EarnChooseSheet: View {
    let direction: EarnDirection
    let products: [EarnProduct]
    let onPick: (EarnProduct) -> Void

    var body: some View {
        VStack(spacing: 4) {
            Text(direction == .in ? "Deposit" : "Withdraw").font(.system(size: 20, weight: .bold))
            Text("Choose product").font(.system(size: 15)).foregroundStyle(Theme.textSecondary)
            VStack(spacing: 0) {
                ForEach(products) { product in
                    Button { onPick(product) } label: {
                        HStack(spacing: 14) {
                            EarnProductLogo(id: product.id, size: 44)
                            VStack(alignment: .leading, spacing: 3) {
                                Text(product.name).font(.system(size: 17, weight: .semibold)).foregroundStyle(Theme.textPrimary)
                                HStack(spacing: 4) {
                                    Text(direction == .out ? "$" + Money.dollars(product.balance) : "Flexible interest")
                                        .foregroundStyle(Theme.textSecondary)
                                    Text("·").foregroundStyle(Theme.textTertiary)
                                    Text("\(EarnRate.percent(product.apy)) APY").foregroundStyle(Theme.confirmed)
                                }
                                .font(.system(size: 14))
                            }
                            Spacer()
                            Icon("chevron.right", size: 14).foregroundStyle(Theme.textTertiary)
                        }
                        .padding(.vertical, 14)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.pressable(scale: 0.98))
                    .accessibilityIdentifier("earn.choose.\(product.id)")
                }
            }
            .padding(.top, 16)
        }
        .padding(.horizontal, 24)
        .padding(.top, 28)
        .padding(.bottom, 16)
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
