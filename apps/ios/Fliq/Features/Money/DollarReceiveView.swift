import SwiftUI

/// Money in from another app or exchange: the dollar wallet's address, to copy, share or scan.
struct DollarReceiveView: View {
    let api: any DollarAPI
    @Environment(\.dismiss) private var dismiss
    @State private var wallet: MoneyWallet?
    @State private var failed = false
    @State private var copied = false

    var body: some View {
        NavigationStack {
            VStack(spacing: 18) {
                if let wallet {
                    QRCode(text: wallet.address, color: .white) { FliqUserMark(size: 40) }
                        .frame(maxWidth: 220)
                        .padding(.top, 24)
                    Text("Send USDC on Solana to this address")
                        .font(.system(size: 15, weight: .medium))
                    Text(wallet.address)
                        .font(.system(size: 14, design: .monospaced))
                        .foregroundStyle(Theme.textSecondary)
                        .multilineTextAlignment(.center)
                        .textSelection(.enabled)
                    if !wallet.canReceive {
                        Text("Your account is still being set up. Try again in a minute.")
                            .font(.system(size: 14))
                            .foregroundStyle(Theme.warning)
                            .multilineTextAlignment(.center)
                    }
                    Spacer()
                    HStack(spacing: 10) {
                        Button(copied ? "Copied" : "Copy") {
                            UIPasteboard.general.string = wallet.address
                            copied = true
                        }
                        .buttonStyle(PrimaryButtonStyle(filled: true))
                        ShareLink(item: wallet.address) { Text("Share") }
                            .buttonStyle(PrimaryButtonStyle())
                    }
                    Text("Only USDC on Solana. Anything else sent here can't be recovered.")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.textMuted)
                        .multilineTextAlignment(.center)
                } else if failed {
                    Spacer()
                    Text("We couldn't load your address. Try again in a moment.")
                        .foregroundStyle(Theme.textSecondary)
                    Button("Try again") { Task { await load() } }.buttonStyle(PrimaryButtonStyle())
                    Spacer()
                } else {
                    Spacer()
                    ProgressView()
                    Spacer()
                }
            }
            .padding(16)
            .fliqScreen("From another app")
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
            .task { await load() }
        }
    }

    private func load() async {
        failed = false
        do { wallet = try await api.wallet() } catch { failed = true }
    }
}
