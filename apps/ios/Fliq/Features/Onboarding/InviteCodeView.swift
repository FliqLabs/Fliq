import SwiftUI

/// After the name: who invited you. Filled in from the invite link when the app was opened with one. Skipping is
/// one tap; the code can still be added from Invite friends in the first week.
struct InviteCodeView: View {
    @Bindable var model: InviteCodeModel
    let onContinue: () -> Void
    @FocusState private var focused: Bool

    var body: some View {
        VStack(spacing: 0) {
            VStack(spacing: 6) {
                Text("Did a friend invite you?")
                    .font(.system(size: 26, weight: .bold))
                    .tracking(-0.52)
                Text("Add their name and you both get points after your first $5")
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(Theme.textSecondary)
                    .multilineTextAlignment(.center)
            }
            .padding(.top, 36)

            InviteCodeField(model: model, focused: $focused)
                .padding(.top, 34)
            InviteCodeStatus(model: model)
                .padding(.top, 16)

            Spacer()

            HStack {
                ChipLabel(text: "Optional", color: Theme.textSecondary)
                Spacer()
                Button(action: save) {
                    if model.isSaving {
                        ChipLabel(text: "Saving", color: Theme.textMuted, working: true)
                    } else {
                        ChipLabel(text: "Continue", symbol: "chevron.right", color: model.canSave ? Theme.confirmed : Theme.textTertiary)
                    }
                }
                .disabled(!model.canSave)
                .accessibilityIdentifier("invite.continue")
            }
            .padding(.bottom, 14)
        }
        .fliqScreen(ground: Theme.onboardingGround, aurora: Aurora(accent: model.inviter == nil ? nil : Theme.confirmed))
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button("Skip", action: onContinue).fontWeight(.semibold).accessibilityIdentifier("invite.skip")
            }
        }
        .onAppear { if model.text.isEmpty { focused = true } }
    }

    /// A refusal is not worth stopping sign-up for: the screen says why, and Skip is right there.
    private func save() {
        Task { if await model.save() { onContinue() } }
    }
}
