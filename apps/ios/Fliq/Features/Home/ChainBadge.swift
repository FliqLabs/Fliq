import SwiftUI

/// The network's mark in a dark ring, on a recipient's avatar or in the network picker.
struct ChainBadge: View {
    let chain: WalletChain?
    var size: CGFloat
    var ring = true

    var body: some View {
        Group {
            if let chain {
                Image(chain.image).resizable().scaledToFit()
            } else {
                Icon("wallet.bifold", size: size * 0.5).foregroundStyle(Theme.textPrimary)
            }
        }
        .frame(width: size, height: size)
        .background(Color(hex: 0x111111))
        .clipShape(Circle())
        .overlay { if ring { Circle().strokeBorder(Color(hex: 0x141414), lineWidth: 2) } }
        .accessibilityHidden(true)
    }
}
