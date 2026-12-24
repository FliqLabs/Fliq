import SwiftUI

/// After the name: who invited you. Filled in when the friend came from an invite link, whether the link opened the
/// app or was tapped before fliq was installed; typed by hand otherwise. Skipping is one tap; the code can still be
/// added from Invite friends in the first week.
struct InviteCodeView: View {
    @Bindable var model: InviteCodeModel
    /// The invite link the app was opened with, read when the step shows: on a cold start it can land after sign-up began.
    var opened: InviteLink? = nil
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
        .task {
            if model.text.isEmpty, opened == nil { focused = true }
            await model.fillIn(opened: opened)
        }
    }

    /// A refusal is not worth stopping sign-up for: the screen says why, and Skip is right there.
    private func save() {
        Task { if await model.save() { onContinue() } }
    }
}
