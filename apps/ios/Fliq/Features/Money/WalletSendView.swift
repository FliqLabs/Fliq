import SwiftUI
import UIKit

/// Send dollars to a wallet on any network: paste the address, check the network, pick the amount, swipe, watch it land.
struct WalletSendView: View {
    @State var model: WalletSendModel
    let onDone: () -> Void
    @Environment(\.openURL) private var openURL
    @FocusState private var addressFocused: Bool
    /// How far the swipe has gone: the amount crumbles into dust with it, and comes back if it's let go.
    @State private var swipe: Double = 0
    /// Once the swipe lands, the rest of the screen crumbles away while Face ID and the send run.
    @State private var commit: Double = 0
    @State private var ink = InkGrains()

    private static let amountFont = UIFont.monospacedDigitSystemFont(ofSize: 46, weight: .bold)

    var body: some View {
        VStack(spacing: 16) {
            switch model.stage {
            case .address: addressStep
            case .amount: amountStep
            case .sending, .done, .failed: progressStep
            }
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 12)
        .fliqScreen()
        .task { await model.loadBalance() }
        // iOS 26 goes back on a swipe anywhere on the screen, which would fight swipe to send. Past the address, back
        // is this button only, as on Cash App's pay screen.
        .navigationBarBackButtonHidden(model.stage != .address)
        .toolbar {
            if model.stage == .amount {
                ToolbarItem(placement: .topBarLeading) {
                    Button { model.backToAddress() } label: { Image(systemName: "chevron.left") }
                        .accessibilityLabel("Back")
                }
            }
            if model.stage == .done {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done", action: onDone).fontWeight(.semibold)
                }
            }
        }
        .animation(.snappy(duration: 0.3), value: model.stage)
    }

    // MARK: Address

    private var addressStep: some View {
        VStack(alignment: .leading, spacing: 14) {
            header
            VStack(alignment: .leading, spacing: 8) {
                Text("Wallet address").font(.system(size: 14)).foregroundStyle(Theme.textSecondary)
                HStack(spacing: 10) {
                    TextField("Paste any wallet address", text: $model.address, axis: .vertical)
                        .font(.system(size: 16, design: .monospaced))
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .lineLimit(1...3)
                        .focused($addressFocused)
                        .submitLabel(.done)
                    if model.address.isEmpty {
                        Button {
                            model.paste(UIPasteboard.general.string)
                        } label: {
                            Label("Paste", systemImage: "doc.on.clipboard").font(.system(size: 14, weight: .semibold))
                        }
                        .buttonStyle(.pressable(scale: 0.95))
                        .padding(.horizontal, 12)
                        .frame(height: 34)
                        .fliqGlass(Capsule())
                    } else {
                        Button { model.address = "" } label: {
                            Icon("xmark.circle.fill", size: 18).foregroundStyle(Theme.textTertiary)
                        }
                        .accessibilityLabel("Clear address")
                    }
                }
                .padding(14)
                .fliqGlass(RoundedRectangle(cornerRadius: 16, style: .continuous))
                if let problem = model.addressProblem {
                    Text(problem).font(.system(size: 13)).foregroundStyle(Theme.warning)
                }
            }
            .onChange(of: model.address) { _, _ in model.detectChain() }
            networkPicker
            if model.address.isEmpty { walletLists }
            note(model.isCrossing
                ? "Arrives on \(model.chain.name) as \(model.chain.token.uppercased()). Check the address and network: money sent to the wrong one can't be brought back."
                : "fliq pays the network fee. Check the address: money sent to the wrong wallet can't be brought back.")
            Spacer(minLength: 0)
            Button("Continue") { model.toAmount() }
                .buttonStyle(PrimaryButtonStyle(filled: true))
                .disabled(!model.canContinue)
        }
        .padding(.top, 4)
    }

    /// Shown for an 0x address, which works on several networks: the person says which one their wallet is on.
    @ViewBuilder private var networkPicker: some View {
        if model.needsNetworkChoice {
            VStack(alignment: .leading, spacing: 8) {
                Text("Which network is it on?").font(.system(size: 14)).foregroundStyle(Theme.textSecondary)
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(WalletChain.evm) { chain in
                            Button { model.chain = chain } label: {
                                HStack(spacing: 6) {
                                    Image(chain.image).resizable().frame(width: 18, height: 18).clipShape(Circle())
                                    Text(chain.name).font(.system(size: 14, weight: .semibold))
                                }
                                .padding(.horizontal, 12)
                                .frame(height: 36)
                                .foregroundStyle(model.chain == chain ? .black : Theme.textPrimary)
                                .background(model.chain == chain ? Theme.textPrimary : Theme.surface, in: Capsule())
                            }
                            .buttonStyle(.pressable(scale: 0.95))
                            .accessibilityAddTraits(model.chain == chain ? .isSelected : [])
                        }
                    }
                }
            }
        } else if !model.address.isEmpty, model.addressProblem == nil {
            HStack(spacing: 8) {
                Image(model.chain.image).resizable().frame(width: 18, height: 18).clipShape(Circle())
                Text("\(model.chain.name) address").font(.system(size: 14, weight: .semibold))
                Icon("checkmark.circle.fill", size: 14).foregroundStyle(Theme.confirmed)
            }
        }
    }

    /// Saved wallets and recent addresses, so a repeat send is one tap, as in Phantom and Revolut.
    @ViewBuilder private var walletLists: some View {
        if !model.savedWallets.isEmpty || !model.recentWallets.isEmpty {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if !model.savedWallets.isEmpty {
                        walletSection("Saved") {
                            ForEach(model.savedWallets) { wallet in
                                walletRow(title: wallet.label, address: wallet.shortAddress, chain: wallet.network) {
                                    if let chain = wallet.network { model.pick(address: wallet.address, chain: chain) }
                                }
                            }
                        }
                    }
                    if !model.recentWallets.isEmpty {
                        walletSection("Recent") {
                            ForEach(model.recentWallets) { wallet in
                                walletRow(title: wallet.shortAddress, address: wallet.network?.name ?? wallet.chain, chain: wallet.network) {
                                    if let chain = wallet.network { model.pick(address: wallet.address, chain: chain) }
                                }
                            }
                        }
                    }
                }
            }
            .scrollIndicators(.hidden)
        }
    }

    private func walletSection<Rows: View>(_ title: String, @ViewBuilder rows: () -> Rows) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(.system(size: 14)).foregroundStyle(Theme.textSecondary)
            VStack(spacing: 0) { rows() }
                .fliqGlass(RoundedRectangle(cornerRadius: 16, style: .continuous))
        }
    }

    private func walletRow(title: String, address: String, chain: WalletChain?, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 12) {
                if let chain {
                    Image(chain.image).resizable().frame(width: 32, height: 32).clipShape(Circle())
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.system(size: 16, weight: .semibold)).foregroundStyle(Theme.textPrimary).lineLimit(1)
                    Text(address).font(.system(size: 13)).foregroundStyle(Theme.textSecondary).lineLimit(1)
                }
                Spacer(minLength: 0)
                Icon("chevron.right", size: 13).foregroundStyle(Theme.textTertiary)
            }
            .padding(.horizontal, 14)
            .frame(height: 60)
            .contentShape(Rectangle())
        }
        .buttonStyle(.pressable(scale: 0.98))
    }

    private var header: some View {
        HStack(alignment: .center, spacing: 14) {
            VStack(alignment: .leading, spacing: 6) {
                Text("Send to a wallet").font(.system(size: 26, weight: .bold))
                Text("Any network: Solana, Base, Arbitrum, Polygon, Ethereum, BNB Chain or Tron.")
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
            Icon("arrow.up.right", size: 22)
                .foregroundStyle(.black)
                .frame(width: 46, height: 46)
                .background(Theme.confirmed, in: Circle())
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .fliqGlass(RoundedRectangle(cornerRadius: 24, style: .continuous))
    }

    // MARK: Amount

    private var amountStep: some View {
        VStack(alignment: .leading, spacing: 14) {
            Button { model.backToAddress() } label: {
                HStack(spacing: 8) {
                    Image(model.chain.image).resizable().frame(width: 16, height: 16).clipShape(Circle())
                    Text("To \(model.shortAddress)").font(.system(size: 14, weight: .semibold, design: .monospaced))
                    Icon("pencil", size: 12).foregroundStyle(Theme.textTertiary)
                }
                .padding(.horizontal, 12)
                .frame(height: 34)
                .fliqGlass(Capsule())
            }
            .buttonStyle(.pressable(scale: 0.96))
            .padding(.top, 4)
            .crumbleAway(commit)
            VStack(alignment: .leading, spacing: 2) {
                Text("You send").font(.system(size: 14)).foregroundStyle(Theme.textSecondary)
                    .crumbleAway(commit)
                Text(amountString)
                    .font(Font(Self.amountFont))
                    .foregroundStyle(amountColor)
                    .contentTransition(.numericText())
                    .lineLimit(1)
                    .minimumScaleFactor(0.5)
                    .animation(.snappy(duration: 0.2), value: model.amountText)
                    .opacity(dust > 0.001 ? 0 : 1)
                    .overlay(alignment: .leading) {
                        if dust > 0.001 {
                            DustText(string: amountString, font: Self.amountFont, color: amountColor, progress: dust, ink: ink)
                                .offset(x: -DustText.room.width * 0.25)
                        }
                    }
            }
            .zIndex(1)
            .onAppear { ink = InkGrains.of(amountString, font: Self.amountFont) }
            .onChange(of: amountString) { _, now in ink = InkGrains.of(now, font: Self.amountFont) }
            HStack {
                Text(model.balance.map { "Balance $\(Money.dollars($0))" } ?? "Checking your balance")
                    .font(.system(size: 14)).foregroundStyle(Theme.textSecondary)
                Spacer()
                Button("Send all") { model.sendAll() }
                    .font(.system(size: 14, weight: .semibold))
                    .padding(.horizontal, 12)
                    .frame(height: 32)
                    .fliqGlass(Capsule())
                    .buttonStyle(.pressable(scale: 0.96))
                    .disabled(model.balance == nil)
            }
            .crumbleAway(commit)
            DetailCard {
                DetailRow("Network", model.chain.name)
                DetailRow("They get", theyGet)
                DetailRow(model.isCrossing ? "Arrives in" : "Network fee", model.isCrossing ? model.chain.eta : "Paid by fliq", isLast: true)
            }
            .crumbleAway(commit)
            if let note = model.minimumNote {
                Text(note).font(.system(size: 13)).foregroundStyle(Theme.warning)
            }
            if let problem = model.problem {
                HStack(alignment: .top, spacing: 10) {
                    Icon("exclamationmark.circle", size: 16).foregroundStyle(Theme.warning)
                    Text(problem).font(.system(size: 14)).foregroundStyle(Theme.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.warning.opacity(0.1), in: RoundedRectangle(cornerRadius: 14))
            }
            Spacer(minLength: 0)
            AmountKeypad(text: model.amountText) { model.type($0) }
                .crumbleAway(commit)
            SwipeToSend(
                title: sendTitle,
                workingTitle: model.approved ? "Sending" : "Face ID",
                isWorking: model.isWorking,
                isEnabled: model.amount != nil && !model.isOverBalance && !model.isBelowMinimum,
                progress: $swipe
            ) { Task { await model.send() } }
        }
        .overlay { DustField(progress: commit) }
        .overlay {
            Text("Sending to \(model.walletName ?? model.shortAddress)")
                .font(.system(size: 15, weight: .medium))
                .foregroundStyle(Theme.textSecondary)
                .opacity(commit > 0.85 ? 1 : 0)
                .blur(radius: commit > 0.85 ? 0 : 6)
                .animation(.easeOut(duration: 0.35), value: commit > 0.85)
                .allowsHitTesting(false)
        }
        // The swipe landed: everything else turns to dust. Face ID cancelled: it all comes back together.
        .onChange(of: model.isWorking) { _, working in
            withAnimation(working ? .easeIn(duration: 0.75) : .spring(duration: 0.6, bounce: 0.1)) {
                commit = working ? 1 : 0
                if !working { swipe = 0 }
            }
        }
    }

    private var amountString: String { "$" + (model.amountText.isEmpty ? "0" : model.amountText) }

    private var amountColor: Color {
        model.amountText.isEmpty ? Theme.textTertiary : model.isOverBalance ? Theme.warning : Theme.textPrimary
    }

    private var dust: Double { max(swipe, commit) }

    private var sendTitle: String {
        if model.isOverBalance { return "More than your balance" }
        guard let amount = model.amount else { return "Enter an amount" }
        return "Swipe to send $\(Money.dollars(amount))"
    }

    private var theyGet: String {
        guard let amount = model.amount else { return "$0" }
        let token = model.chain.token.uppercased()
        return model.isCrossing ? "About \(Money.dollars(amount)) \(token)" : "$\(Money.dollars(amount)) \(token)"
    }

    // MARK: Progress

    @ViewBuilder private var progressStep: some View {
        if model.stage == .done { doneStep } else { workingStep }
    }

    /// Landed: the coin wears the network it went to, the amount counts up, the details sharpen in.
    private var doneStep: some View {
        VStack(spacing: 16) {
            Spacer()
            SentCelebration(
                symbol: "$",
                amount: model.amount.map { Double($0.baseUnits) / 1_000_000 } ?? 0,
                badge: .image(model.chain.image),
                caption: statusDetail
            ) {
                VStack(spacing: 0) {
                    doneRow("To", model.walletName ?? model.shortAddress)
                    doneRow("Network", model.chain.name)
                    doneRow("They got", model.receives.map { "\($0) \(model.receivesToken)" } ?? theyGet, last: true)
                }
                .fliqGlass(RoundedRectangle(cornerRadius: 20, style: .continuous))
                .padding(.top, 10)
            }
            Spacer()
            if model.offersToSave { saveOffer }
            if let url = model.explorer {
                Button { openURL(url) } label: { Label("View the transaction", systemImage: "arrow.up.right") }
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.textSecondary)
                    .frame(height: 40)
            }
        }
    }

    private func doneRow(_ title: String, _ value: String, last: Bool = false) -> some View {
        HStack {
            Text(title).foregroundStyle(Theme.textSecondary)
            Spacer()
            Text(value).fontWeight(.medium).lineLimit(1)
        }
        .font(.system(size: 15))
        .padding(.horizontal, 16)
        .frame(height: 48)
        .overlay(alignment: .bottom) {
            if !last { Rectangle().fill(Color.white.opacity(0.08)).frame(height: 1).padding(.leading, 16) }
        }
    }

    private var workingStep: some View {
        VStack(spacing: 18) {
            Spacer()
            ZStack {
                Circle().fill(statusTint.opacity(0.15)).frame(width: 96, height: 96)
                if model.stage == .sending {
                    ProgressView().controlSize(.large).tint(Theme.textPrimary)
                } else {
                    Icon(model.stage == .done ? "checkmark" : "exclamationmark", size: 40).foregroundStyle(statusTint)
                }
            }
            .sensoryFeedback(.success, trigger: model.stage) { _, now in now == .done }
            VStack(spacing: 6) {
                Text(statusTitle).font(.system(size: 24, weight: .bold)).multilineTextAlignment(.center)
                Text(statusDetail)
                    .font(.system(size: 15)).foregroundStyle(Theme.textSecondary).multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
            }
            WalletSendSteps(stage: model.stage, network: model.chain.name, crossing: model.isCrossing, leftBalance: model.leftSolana)
            Spacer()
            if model.stage == .done, model.offersToSave { saveOffer }
            if model.stage == .done, let url = model.explorer {
                Button { openURL(url) } label: { Label("View the transaction", systemImage: "arrow.up.right.square") }
                    .buttonStyle(PrimaryButtonStyle(capsule: true))
            }
            Button("Done", action: onDone).buttonStyle(PrimaryButtonStyle(capsule: true, glass: true))
        }
    }

    @State private var walletLabel = ""
    @State private var saveProblem: String?
    @State private var isSaving = false

    /// Cash App and Revolut offer to keep a new recipient right after the first send.
    private var saveOffer: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Save this wallet for next time?").font(.system(size: 15, weight: .semibold))
            HStack(spacing: 8) {
                TextField("Name, like My Base wallet", text: $walletLabel)
                    .font(.system(size: 16))
                    .submitLabel(.done)
                    .padding(.horizontal, 12)
                    .frame(height: 44)
                    .fliqGlass(RoundedRectangle(cornerRadius: 12, style: .continuous))
                Button(isSaving ? "Saving" : "Save") {
                    isSaving = true
                    Task {
                        saveProblem = await model.saveWallet(named: walletLabel)
                        isSaving = false
                    }
                }
                .font(.system(size: 15, weight: .semibold))
                .disabled(isSaving || walletLabel.trimmingCharacters(in: .whitespaces).isEmpty)
                .padding(.horizontal, 14)
                .frame(height: 44)
                .fliqGlass(Capsule())
            }
            if let saveProblem, !saveProblem.isEmpty {
                Text(saveProblem).font(.system(size: 13)).foregroundStyle(Theme.warning)
            }
            Button("Not now") { model.skipSaving() }
                .font(.system(size: 14)).foregroundStyle(Theme.textSecondary)
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .fliqGlass(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    private var statusTint: Color {
        switch model.stage {
        case .done: Theme.confirmed
        case .failed: Theme.warning
        default: Theme.textPrimary
        }
    }

    private var amountWords: String { model.amount.map { "$\(Money.dollars($0))" } ?? "Your dollars" }

    private var statusTitle: String {
        switch model.stage {
        case .done: "\(amountWords) sent"
        case .failed: "It didn't go through"
        default: "Sending \(amountWords)"
        }
    }

    private var statusDetail: String {
        switch model.stage {
        case .done: model.receives.map { "\($0) \(model.receivesToken) is in \(model.shortAddress) on \(model.chain.name)." } ?? "It's in \(model.shortAddress) now."
        case .failed: model.leftSolana ? "The network couldn't take it, so it's coming back to your balance." : "Nothing left your balance. Try again in a moment."
        default: "To \(model.shortAddress) on \(model.chain.name). Usually \(model.chain.eta)."
        }
    }

    private func note(_ text: String) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Icon("info.circle", size: 15).foregroundStyle(Theme.textSecondary)
            Text(text).font(.system(size: 13)).foregroundStyle(Theme.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// Approved, on Solana, in their wallet.
private struct WalletSendSteps: View {
    let stage: WalletSendModel.Stage
    var network = "Solana"
    var crossing = false
    var leftBalance = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            row("Approved with Face ID", done: true)
            if crossing {
                row("Left your balance", done: leftBalance || stage == .done, active: stage == .sending && !leftBalance)
                row("Crossing to \(network)", done: stage == .done, active: stage == .sending && leftBalance)
            } else {
                row("On its way on Solana", done: stage == .done, active: stage == .sending)
            }
            row("In their wallet", done: stage == .done)
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .fliqGlass(RoundedRectangle(cornerRadius: 24, style: .continuous))
        .opacity(stage == .failed ? 0.5 : 1)
    }

    private func row(_ title: String, done: Bool, active: Bool = false) -> some View {
        HStack(spacing: 12) {
            Group {
                if done {
                    Image(systemName: "checkmark.circle.fill").foregroundStyle(Theme.confirmed)
                } else if active {
                    ProgressView().controlSize(.small)
                } else {
                    Circle().strokeBorder(Color.white.opacity(0.25), lineWidth: 1.5).frame(width: 12, height: 12)
                }
            }
            .frame(width: 22, height: 22)
            Text(title).font(.system(size: 15, weight: active ? .semibold : .regular))
                .foregroundStyle(done || active ? Theme.textPrimary : Theme.textTertiary)
        }
    }
}
