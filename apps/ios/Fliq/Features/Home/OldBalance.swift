import Observation
import SwiftUI

/// Money still in the old NEAR vault after the move to the dollar wallet, such as a payment from someone on an older
/// app. One Face ID sends all of it to this account's own dollar wallet, the way any send to another network goes.
enum OldBalance {
    /// Below this the network fee would eat most of it, so Home does not offer the move.
    static let smallest = TokenAmount(decimalString: "0.50") ?? .zero
}

struct OldBalanceCard: View {
    let balance: TokenAmount

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Waiting for you")
                .font(.system(size: 12, weight: .semibold))
                .padding(.horizontal, 10)
                .frame(height: 24)
                .background(Theme.shade(0.25), in: Capsule())
            Spacer(minLength: 8)
            Text("$\(Money.dollars(balance)) to add")
                .font(.system(size: 22, weight: .bold))
            Text("Sent to your old fliq balance. Tap to add it to your balance.")
                .font(.system(size: 14))
                .foregroundStyle(Theme.textSecondary)
                .padding(.top, 8)
        }
        .homeCard(tint: Theme.confirmed, strength: 0.45)
    }
}

@MainActor
@Observable
final class MoveOldBalanceModel {
    enum Stage: Equatable { case ready, moving, done }

    private(set) var stage = Stage.ready
    private(set) var problem: String?
    private(set) var receives: TokenAmount?
    @ObservationIgnored private var flow: WithdrawFlow?

    func run(_ environment: AppEnvironment) async {
        guard stage == .ready, let dollarAPI = environment.dollarAPI else { return }
        stage = .moving
        problem = nil
        do {
            let address = try await dollarAPI.wallet().address
            let flow = flow ?? WithdrawFlow(
                withdrawals: environment.withdrawals,
                sends: environment.sends,
                vault: environment.oldVault,
                network: environment.isLive ? .current : .testnet,
                recovery: environment.recovery,
                onLeftVault: { await environment.refreshVault() }
            )
            self.flow = flow
            await flow.loadNetworks()
            guard let solana = flow.networks.first(where: { $0.chain == "solana" }) else {
                return fail("Moving it isn't available right now. Your money is safe. Try again in a few minutes.")
            }
            flow.network = solana
            flow.addressText = address
            flow.useEverything()
            await flow.checkAddress()
            await flow.prepare()
            guard await flow.send() else {
                return fail(flow.errorMessage ?? "Nothing moved. Try again.", cancelled: flow.errorMessage == nil)
            }
            receives = flow.sent?.receives
            stage = .done
            await environment.refreshVault()
        } catch {
            fail("Couldn't reach fliq. Nothing moved. Try again.")
        }
    }

    private func fail(_ message: String, cancelled: Bool = false) {
        problem = cancelled ? nil : message
        stage = .ready
    }
}

struct MoveOldBalanceSheet: View {
    @Environment(AppEnvironment.self) private var environment
    @Environment(\.dismiss) private var dismiss
    @State private var model = MoveOldBalanceModel()

    var body: some View {
        let balance = environment.oldVault.balance
        VStack(alignment: .leading, spacing: 18) {
            Image(systemName: model.stage == .done ? "checkmark.circle.fill" : "arrow.down.circle.fill")
                .font(.system(size: 52))
                .foregroundStyle(model.stage == .done ? Theme.confirmed : Theme.textPrimary)
                .contentTransition(.symbolEffect(.replace))
                .frame(maxWidth: .infinity)
                .padding(.top, 28)
            VStack(alignment: .leading, spacing: 6) {
                Text(model.stage == .done ? "On its way" : "Add $\(Money.dollars(balance)) to your balance")
                    .font(.system(size: 24, weight: .bold))
                    .contentTransition(.opacity)
                Text(detail).font(.system(size: 14)).foregroundStyle(Theme.textSecondary)
            }
            if let problem = model.problem {
                Text(problem).font(.system(size: 14)).foregroundStyle(Theme.warning)
            }
            Button {
                if model.stage == .done { dismiss() } else { Task { await model.run(environment) } }
            } label: {
                HStack(spacing: 10) {
                    if model.stage == .moving { ProgressView().tint(Theme.onInverse) }
                    Text(label).contentTransition(.opacity)
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(PrimaryButtonStyle(filled: true))
            .allowsHitTesting(model.stage != .moving)
        }
        .padding(.horizontal, 20)
        .padding(.bottom, 12)
        .animation(.smooth(duration: 0.3), value: model.stage)
        .sensoryFeedback(.success, trigger: model.stage) { _, now in now == .done }
        .interactiveDismissDisabled(model.stage == .moving)
    }

    private var detail: String {
        if model.stage == .done {
            let amount = model.receives.map { "$\(Money.dollars($0))" } ?? "It"
            return "\(amount) lands in your balance in under a minute."
        }
        return "Someone paid you from an older fliq app, so it went to your old balance. One Face ID adds it here. A network fee of about a cent applies."
    }

    private var label: String {
        switch model.stage {
        case .ready: model.problem == nil ? "Add with Face ID" : "Try again"
        case .moving: "Adding"
        case .done: "Done"
        }
    }
}
