import SwiftUI

/// What Add money and Send open: a short card of ways, over a blurred Home. Drawn by Home itself rather than as a
/// system sheet, so the blur leaves the instant the card does.
enum MoneyChoice: Identifiable {
    case add, send

    var id: Self { self }
}

enum MoneyWay {
    case bankDeposit, wallet, fliqName
    case bank(VerifiedAccount), person(String), toWallet(String), toBank, saved
}

struct MoneyChoiceCard: View {
    let choice: MoneyChoice
    let hasName: Bool
    let api: any FliqAPI
    let saved: [VerifiedAccount]
    let onClose: () -> Void
    let onPick: (MoneyWay) -> Void
    @State private var pull: CGFloat = 0

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Spacer()
                Button(action: onClose) {
                    Icon("xmark", size: 16)
                        .foregroundStyle(Theme.textPrimary)
                        .frame(width: 40, height: 40)
                        .background(Theme.surfaceRaised, in: Circle())
                }
                .buttonStyle(.pressable)
                .accessibilityLabel("Close")
            }
            Icon(choice == .add ? "plus" : "paperplane", size: 30)
                .foregroundStyle(Theme.textSecondary)
                .frame(width: 64, height: 64)
                .fliqGlass(Circle())
            Text(choice == .add ? "Add money" : "Send money")
                .font(.system(size: 24, weight: .bold))
                .tracking(-0.4)
                .padding(.top, 16)
            Text(choice == .add ? "It lands in your balance as dollars." : "Paste it. We work out the rest.")
                .font(.system(size: 15))
                .foregroundStyle(Theme.textSecondary)
                .padding(.top, 6)
            Group {
                if choice == .send {
                    SendBox(api: api, saved: saved, onPick: onPick)
                } else {
                    VStack(spacing: 0) { addRows }
                        .fliqGlass(RoundedRectangle(cornerRadius: 24))
                }
            }
            .padding(.top, 24)
        }
        .padding(16)
        .padding(.bottom, 8)
        .background(Color(hex: 0x161616), in: RoundedRectangle(cornerRadius: 36, style: .continuous))
        .padding(.horizontal, 8)
        .offset(y: pull)
        .gesture(
            DragGesture()
                .onChanged { pull = max(0, $0.translation.height) }
                .onEnded { value in
                    if value.translation.height > 90 || value.velocity.height > 600 { onClose() }
                    withAnimation(.snappy(duration: 0.2)) { pull = 0 }
                }
        )
    }

    @ViewBuilder private var addRows: some View {
        SheetRow(title: "Bank transfer", detail: "Pay in naira from any Nigerian bank", grouped: true, action: { onPick(.bankDeposit) }) {
            NigeriaFlag(size: 36)
        } trailing: {
            LogoStack(images: ["Bank-gtbank", "Bank-opay", "Bank-access-bank"])
        }
        SheetDivider()
        SheetRow(title: "External wallet", detail: "From any wallet or exchange", grouped: true, action: { onPick(.wallet) }) {
            Icon("wallet.bifold", size: 24)
        }
        if hasName {
            SheetDivider()
            SheetRow(title: "Your fliq name", detail: "Anyone on fliq can pay you", grouped: true, action: { onPick(.fliqName) }) {
                NEARMark(size: 22)
            }
        }
    }
}
