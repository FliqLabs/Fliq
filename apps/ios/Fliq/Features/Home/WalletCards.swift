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

/// Home's card until the naira partner has the person's identity details. Bank top-ups ask for them anyway.
struct VerifyIdentityCard: View {
    var body: some View {
        HStack(alignment: .center, spacing: 16) {
            VStack(alignment: .leading, spacing: 6) {
                Text("Before your first naira top-up").font(.system(size: 13)).foregroundStyle(Theme.textSecondary)
                Text("Verify who you are")
                    .font(.system(size: 22, weight: .bold))
                Text("Your name, date of birth and BVN or NIN. Once.")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.textSecondary)
                    .lineLimit(2)
            }
            Spacer(minLength: 0)
            Icon("person.text.rectangle", size: 40)
                .foregroundStyle(Theme.textPrimary)
                .frame(width: 88, height: 88)
                .fliqGlass(RoundedRectangle(cornerRadius: 22))
        }
        .homeCard(tint: Color(hex: 0xFFB020), strength: 0.3)
    }
}

/// Saves the identity details on their own, from the Home card.
struct VerifyIdentitySheet: View {
    let api: any DollarAPI
    let onSaved: () -> Void
    @State private var identity = TopUpIdentity.blank
    @State private var problem: String?
    @State private var isSaving = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Text("Verify who you are").font(.system(size: 22, weight: .bold)).padding(.top, 24)
                Text("Needed once to add money in naira. Use the name on your bank account. It is kept encrypted.")
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.textSecondary)
                IdentityFields(identity: $identity)
                if let problem {
                    Text(problem).font(.system(size: 14)).foregroundStyle(Theme.warning)
                }
                Button(isSaving ? "Saving" : "Save") { Task { await save() } }
                    .buttonStyle(PrimaryButtonStyle(filled: true))
                    .disabled(!identity.isComplete || isSaving)
                    .padding(.top, 8)
            }
            .padding(.horizontal, 20)
        }
        .scrollDismissesKeyboard(.interactively)
    }

    private func save() async {
        isSaving = true
        defer { isSaving = false }
        do {
            try await api.saveKyc(identity)
            onSaved()
            dismiss()
        } catch APIError.server(_, let detail) {
            problem = detail.message
        } catch {
            problem = "We couldn't save that just now. Try again."
        }
    }
}

/// Makes the wallet's passkey, asks the API for the wallet, then switches the app to it.
@MainActor
@Observable
final class MoveDollarsModel {
    private(set) var isWorking = false
    private(set) var problem: String?

    func run(_ environment: AppEnvironment, passkeys: PasskeyAuthenticator = PasskeyAuthenticator()) async -> Bool {
        guard let api = environment.dollarAPI, !isWorking else { return false }
        isWorking = true
        problem = nil
        defer { isWorking = false }
        do {
            let options = try await api.walletOptions()
            let credential = try await passkeys.register(options)
            PasskeyMemory().remember(passkeys.lastCredentialID)
            _ = try await api.createWallet(challengeId: options.challengeId, credential: credential)
            await environment.movedToDollarWallet()
            return true
        } catch PasskeyError.cancelled {
            return false
        } catch APIError.server(status: 409, _) {
            await environment.movedToDollarWallet()
            return true
        } catch APIError.server(_, let detail) {
            problem = detail.message
        } catch {
            problem = "We couldn't set up your wallet just now. Try again."
        }
        return false
    }
}

struct MoveDollarsSheet: View {
    let balance: TokenAmount
    @Environment(AppEnvironment.self) private var environment
    @Environment(\.dismiss) private var dismiss
    @State private var model = MoveDollarsModel()

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Your dollar wallet").font(.system(size: 22, weight: .bold)).padding(.top, 24)
            point("faceid", "Approve once with Face ID. It replaces your fliq passkey, and you sign in with it as before.")
            if !(balance == .zero) {
                point("arrow.right.circle", "fliq moves your $\(Money.dollars(balance)) to it, usually within a day.")
            }
            point("person.crop.circle", "Your name, contacts, saved banks and history stay the same.")
            Spacer(minLength: 0)
            if let problem = model.problem {
                Text(problem).font(.system(size: 14)).foregroundStyle(Theme.warning)
            }
            Button(model.isWorking ? "Setting up" : "Continue with Face ID") {
                Task { if await model.run(environment) { dismiss() } }
            }
            .buttonStyle(PrimaryButtonStyle(filled: true))
            .disabled(model.isWorking)
        }
        .padding(.horizontal, 20)
        .padding(.bottom, 12)
    }

    private func point(_ icon: String, _ text: String) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Icon(icon, size: 18).foregroundStyle(Theme.textPrimary).frame(width: 24)
            Text(text).font(.system(size: 15)).foregroundStyle(Theme.textSecondary)
        }
    }
}
