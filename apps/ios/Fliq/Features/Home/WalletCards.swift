import Observation
import SwiftUI

/// Home's card for an account still on the NEAR vault: one Face ID gives it a dollar wallet, and fliq moves the
/// vault balance over.
struct MoveDollarsCard: View {
    let balance: TokenAmount

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("New")
                .font(.system(size: 12, weight: .semibold))
                .padding(.horizontal, 10)
                .frame(height: 24)
                .background(Color.black.opacity(0.25), in: Capsule())
            Spacer(minLength: 8)
            Text("Move to your dollar wallet")
                .font(.system(size: 22, weight: .bold))
            Text((balance == .zero) ? "One Face ID. Faster sends and cash-outs." : "One Face ID, and fliq moves your $\(Money.dollars(balance)) over.")
                .font(.system(size: 14))
                .foregroundStyle(Theme.textSecondary)
                .padding(.top, 8)
        }
        .homeCard(tint: Color(hex: 0x5A50FF), strength: 0.5)
    }
}

/// Home's card until the naira partner has the person's identity details: the first of two levels.
struct VerifyIdentityCard: View {
    var body: some View {
        HStack(alignment: .center, spacing: 16) {
            VStack(alignment: .leading, spacing: 6) {
                Text("Level 1 of 2").font(.system(size: 13, weight: .medium)).foregroundStyle(Theme.warning)
                Text("Verify to add naira")
                    .font(.system(size: 22, weight: .bold))
                Text("Name, date of birth and BVN or NIN. About a minute, once.")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.textSecondary)
                    .lineLimit(2)
            }
            Spacer(minLength: 0)
            LevelRing(progress: 0.08, icon: "checkmark.shield")
                .frame(width: 84, height: 84)
        }
        .homeCard(tint: Color(hex: 0xFFB020), strength: 0.3)
    }
}

/// How far through the levels the person is, with what the next one is about in the middle.
private struct LevelRing: View {
    let progress: Double
    let icon: String
    @State private var shown = 0.0

    var body: some View {
        ZStack {
            Circle().stroke(Color.white.opacity(0.08), lineWidth: 7)
            Circle()
                .trim(from: 0, to: shown)
                .stroke(Theme.warning, style: StrokeStyle(lineWidth: 7, lineCap: .round))
                .rotationEffect(.degrees(-90))
            Icon(icon, size: 30).foregroundStyle(Theme.textPrimary)
        }
        .onAppear { withAnimation(.smooth(duration: 0.9).delay(0.2)) { shown = progress } }
        .accessibilityHidden(true)
    }
}

/// Level 1 in two short steps: who you are, then a look over it before it is saved. Ends on the levels.
struct VerifyIdentitySheet: View {
    let api: any DollarAPI
    let onSaved: (String) -> Void
    @State private var identity = TopUpIdentity.blank
    @State private var stage = Stage.about
    @State private var problem: String?
    @State private var isSaving = false
    @Environment(\.dismiss) private var dismiss

    enum Stage: Int { case about, check, done }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                if stage != .done { progress }
                Group {
                    switch stage {
                    case .about: about
                    case .check: check
                    case .done: done
                    }
                }
                .transition(.asymmetric(insertion: .move(edge: .trailing).combined(with: .opacity), removal: .opacity))
            }
            .padding(.horizontal, 20)
            .padding(.top, 24)
            .padding(.bottom, 16)
            .animation(.smooth(duration: 0.35), value: stage)
        }
        .scrollDismissesKeyboard(.interactively)
        .sensoryFeedback(.success, trigger: stage) { _, now in now == .done }
    }

    private var progress: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                ForEach(0..<2, id: \.self) { step in
                    Capsule()
                        .fill(step <= stage.rawValue ? Theme.textPrimary : Color.white.opacity(0.12))
                        .frame(height: 4)
                }
            }
            Text("Step \(stage.rawValue + 1) of 2").font(.system(size: 12)).foregroundStyle(Theme.textTertiary)
        }
    }

    private var about: some View {
        VStack(alignment: .leading, spacing: 14) {
            heading("About you", "A one-time check. Use the details your bank has for you.")
            IdentityFields(identity: $identity)
            Button("Continue") { stage = .check }
                .buttonStyle(PrimaryButtonStyle(filled: true))
                .disabled(!identity.isComplete)
                .padding(.top, 6)
        }
    }

    private var check: some View {
        VStack(alignment: .leading, spacing: 14) {
            heading("Check your details", "Your name must match your bank account exactly, middle name included, or naira top-ups are refused.")
            VStack(spacing: 0) {
                row("Name", identity.fullName)
                Divider().overlay(Color.white.opacity(0.06))
                row("Date of birth", identity.birthDate.formatted(date: .long, time: .omitted))
                Divider().overlay(Color.white.opacity(0.06))
                row(identity.document == .bvn ? "BVN" : "NIN", "••••••• " + identity.number.suffix(4))
            }
            .padding(.horizontal, 16)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 18))
            HStack(alignment: .top, spacing: 10) {
                Icon("lock.fill", size: 14).foregroundStyle(Theme.textTertiary)
                Text("Kept encrypted. Shared only with Paycrest, our naira partner, when you add naira.")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.textTertiary)
            }
            if let problem {
                Text(problem).font(.system(size: 14)).foregroundStyle(Theme.warning)
            }
            Button { Task { await save() } } label: {
                HStack(spacing: 10) {
                    if isSaving { ProgressView().tint(.black) }
                    Text(isSaving ? "Verifying" : "Verify")
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(PrimaryButtonStyle(filled: true))
            .disabled(isSaving)
            .padding(.top, 6)
            Button("Edit") { stage = .about }
                .buttonStyle(PrimaryButtonStyle())
                .disabled(isSaving)
        }
    }

    private var done: some View {
        VStack(alignment: .leading, spacing: 18) {
            Image(systemName: "checkmark.seal.fill")
                .font(.system(size: 56))
                .foregroundStyle(Theme.confirmed)
                .symbolEffect(.bounce, value: stage)
                .frame(maxWidth: .infinity)
                .padding(.top, 8)
            Text("You're verified")
                .font(.system(size: 26, weight: .bold))
                .frame(maxWidth: .infinity)
            VStack(spacing: 10) {
                level("Level 1", "Add naira and cash out", state: "Unlocked", icon: "checkmark.circle.fill", tint: Theme.confirmed)
                level("Level 2", "Card and sending abroad", state: "Coming soon", icon: "lock.fill", tint: Theme.textTertiary)
            }
            Button("Done") { dismiss() }
                .buttonStyle(PrimaryButtonStyle(filled: true))
                .padding(.top, 4)
        }
    }

    private func heading(_ title: String, _ detail: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.system(size: 24, weight: .bold))
            Text(detail).font(.system(size: 14)).foregroundStyle(Theme.textSecondary)
        }
    }

    private func row(_ label: String, _ value: String) -> some View {
        HStack {
            Text(label).foregroundStyle(Theme.textSecondary)
            Spacer()
            Text(value).fontWeight(.medium).monospacedDigit()
        }
        .font(.system(size: 15))
        .frame(height: 50)
    }

    private func level(_ name: String, _ detail: String, state: String, icon: String, tint: Color) -> some View {
        HStack(spacing: 12) {
            Icon(icon, size: 20).foregroundStyle(tint)
            VStack(alignment: .leading, spacing: 2) {
                Text(name).font(.system(size: 13)).foregroundStyle(Theme.textTertiary)
                Text(detail).font(.system(size: 16, weight: .semibold))
            }
            Spacer()
            Text(state).font(.system(size: 13, weight: .medium)).foregroundStyle(tint)
        }
        .padding(16)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 18))
    }

    private func save() async {
        isSaving = true
        problem = nil
        defer { isSaving = false }
        do {
            try await api.saveKyc(identity)
            onSaved(identity.fullName)
            stage = .done
        } catch APIError.server(_, let detail) {
            problem = detail.message
        } catch {
            problem = "We couldn't save that just now. Try again."
        }
    }
}

/// Makes the wallet's passkey, asks the API for the wallet, then switches the app to it, one visible step at a time.
@MainActor
@Observable
final class MoveDollarsModel {
    enum Step: Int, CaseIterable {
        case faceID, wallet, switchOver

        var title: String {
            switch self {
            case .faceID: "Approve with Face ID"
            case .wallet: "Create your dollar wallet"
            case .switchOver: "Switch fliq to it"
            }
        }

        var working: String {
            switch self {
            case .faceID: "Waiting for Face ID"
            case .wallet: "Creating your wallet"
            case .switchOver: "Switching over"
            }
        }
    }

    /// Makes the passkey and returns its response with its id.
    typealias Register = @MainActor (PasskeyOptions) async throws -> (credential: Data, id: Data?)

    private(set) var step: Step?
    private(set) var isDone = false
    private(set) var problem: String?
    private let register: Register

    init(register: @escaping Register) {
        self.register = register
    }

    /// Face ID on a phone. UI tests have none, so they get a stand-in that takes a moment like the real sheet does.
    static func forThisBuild() -> MoveDollarsModel {
        if ProcessInfo.processInfo.arguments.contains("--ui-testing") {
            return MoveDollarsModel { _ in
                try await Task.sleep(for: .seconds(1))
                return (Data("{}".utf8), nil)
            }
        }
        return MoveDollarsModel { options in
            let passkeys = PasskeyAuthenticator()
            let credential = try await passkeys.register(options)
            return (credential, passkeys.lastCredentialID)
        }
    }

    var isWorking: Bool { step != nil && !isDone }

    func run(_ environment: AppEnvironment) async {
        guard let api = environment.dollarAPI, !isWorking, !isDone else { return }
        problem = nil
        step = .faceID
        do {
            let options = try await api.walletOptions()
            let made = try await register(options)
            PasskeyMemory().remember(made.id)
            let credential = made.credential
            step = .wallet
            _ = try await api.createWallet(challengeId: options.challengeId, credential: credential)
            step = .switchOver
            await environment.movedToDollarWallet()
            isDone = true
        } catch PasskeyError.cancelled {
            step = nil
        } catch APIError.server(status: 409, let detail) where detail.message.contains("already has") {
            step = .switchOver
            await environment.movedToDollarWallet()
            isDone = true
        } catch APIError.server(_, let detail) {
            step = nil
            problem = detail.message
        } catch {
            step = nil
            problem = "We couldn't set up your wallet just now. Try again."
        }
    }

    /// Done steps get a tick, the current one a spinner, the rest an empty circle.
    func state(of item: Step) -> StepState {
        if isDone { return .done }
        guard let step else { return .waiting }
        if item.rawValue < step.rawValue { return .done }
        return item == step ? .working : .waiting
    }

    enum StepState { case waiting, working, done }
}

struct MoveDollarsSheet: View {
    let balance: TokenAmount
    @Environment(AppEnvironment.self) private var environment
    @Environment(\.dismiss) private var dismiss
    @State private var model = MoveDollarsModel.forThisBuild()

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            VaultToWallet(moving: model.isWorking, done: model.isDone)
                .frame(height: 76)
                .frame(maxWidth: .infinity)
                .padding(.top, 28)
            VStack(alignment: .leading, spacing: 6) {
                Text(model.isDone ? "You're on your dollar wallet" : "Your dollar wallet")
                    .font(.system(size: 24, weight: .bold))
                    .contentTransition(.opacity)
                Text(detail).font(.system(size: 14)).foregroundStyle(Theme.textSecondary)
            }
            VStack(alignment: .leading, spacing: 14) {
                ForEach(MoveDollarsModel.Step.allCases, id: \.rawValue) { item in
                    stepRow(item)
                }
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 18))
            if let problem = model.problem {
                Text(problem).font(.system(size: 14)).foregroundStyle(Theme.warning)
            }
            button
        }
        .padding(.horizontal, 20)
        .padding(.bottom, 12)
        .animation(.smooth(duration: 0.3), value: model.step)
        .animation(.smooth(duration: 0.3), value: model.isDone)
        .sensoryFeedback(.success, trigger: model.isDone) { _, done in done }
        .task(id: model.isDone) {
            guard model.isDone else { return }
            try? await Task.sleep(for: .seconds(1.6))
            dismiss()
        }
        .interactiveDismissDisabled(model.isWorking)
    }

    private var detail: String {
        if model.isDone { return "Your name, contacts, saved banks and history are all here." }
        if balance == .zero { return "Face ID replaces your fliq passkey. You sign in with it as before." }
        return "Face ID replaces your fliq passkey. fliq then moves your $\(Money.dollars(balance)), usually within a day."
    }

    private var button: some View {
        Button { Task { await model.run(environment) } } label: {
            HStack(spacing: 10) {
                if model.isWorking { ProgressView().tint(.black) }
                if model.isDone { Image(systemName: "checkmark") }
                Text(label).contentTransition(.opacity)
            }
            .frame(maxWidth: .infinity)
        }
        .buttonStyle(PrimaryButtonStyle(filled: true))
        .allowsHitTesting(!model.isWorking && !model.isDone)
    }

    private var label: String {
        if model.isDone { return "All set" }
        if let step = model.step { return step.working }
        return model.problem == nil ? "Continue with Face ID" : "Try again"
    }

    private func stepRow(_ item: MoveDollarsModel.Step) -> some View {
        HStack(spacing: 12) {
            Group {
                switch model.state(of: item) {
                case .waiting: Circle().strokeBorder(Color.white.opacity(0.2), lineWidth: 1.5)
                case .working: ProgressView().controlSize(.small)
                case .done: Image(systemName: "checkmark.circle.fill").resizable().foregroundStyle(Theme.confirmed)
                        .transition(.scale.combined(with: .opacity))
                }
            }
            .frame(width: 20, height: 20)
            Text(item.title)
                .font(.system(size: 15, weight: model.state(of: item) == .working ? .semibold : .regular))
                .foregroundStyle(model.state(of: item) == .waiting ? Theme.textTertiary : Theme.textPrimary)
        }
    }
}

/// The vault on the left, the dollar wallet on the right, and dollars travelling between them while it works.
private struct VaultToWallet: View {
    let moving: Bool
    let done: Bool

    var body: some View {
        HStack(spacing: 0) {
            end("building.columns", tint: Color.white.opacity(done ? 0.3 : 0.9))
            TimelineView(.animation(minimumInterval: 1 / 60, paused: !moving)) { context in
                Canvas { canvas, size in
                    let mid = size.height / 2
                    var line = Path()
                    line.move(to: CGPoint(x: 0, y: mid))
                    line.addLine(to: CGPoint(x: size.width, y: mid))
                    canvas.stroke(line, with: .color(.white.opacity(0.15)), style: StrokeStyle(lineWidth: 2, dash: [4, 6]))
                    guard moving else { return }
                    let time = context.date.timeIntervalSinceReferenceDate
                    for index in 0..<3 {
                        let phase = (time / 1.2 + Double(index) / 3).truncatingRemainder(dividingBy: 1)
                        let point = CGPoint(x: size.width * phase, y: mid)
                        let dot = Path(ellipseIn: CGRect(x: point.x - 4, y: point.y - 4, width: 8, height: 8))
                        canvas.fill(dot, with: .color(Color(hex: 0x7158FF).opacity(sin(phase * .pi))))
                    }
                }
            }
            .frame(height: 76)
            end(done ? "checkmark" : "dollarsign", tint: done ? Theme.confirmed : Theme.textPrimary)
                .scaleEffect(done ? 1.08 : 1)
        }
        .padding(.horizontal, 24)
        .accessibilityHidden(true)
    }

    private func end(_ icon: String, tint: Color) -> some View {
        Icon(icon, size: 28)
            .foregroundStyle(tint)
            .frame(width: 64, height: 64)
            .fliqGlass(Circle())
    }
}

extension View {
    /// A sheet exactly as tall as what it shows, so a short sheet has no empty space under it.
    func fittedSheet() -> some View {
        modifier(FittedSheet())
    }
}

private struct FittedSheet: ViewModifier {
    @State private var height: CGFloat = 420

    func body(content: Content) -> some View {
        content
            .fixedSize(horizontal: false, vertical: true)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
            .presentationDetents([.height(height)])
    }
}
