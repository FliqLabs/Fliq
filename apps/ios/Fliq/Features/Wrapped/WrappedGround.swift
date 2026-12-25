import SwiftUI

/// The three colours a slide glows in, over a near-black base. Each slide has its own, so moving on feels like
/// walking into a different room.
struct WrappedPalette: Equatable, Sendable {
    let base: UInt32
    let first: UInt32
    let second: UInt32
    let third: UInt32

    static func of(_ scene: WrappedStory.Scene) -> WrappedPalette {
        switch scene {
        // fliq's own blue and violet open and close the story.
        case .cover, .summary: WrappedPalette(base: 0x07060F, first: 0x1E2CFF, second: 0x7158FF, third: 0xC9AAFF)
        case .dayOne: WrappedPalette(base: 0x04100F, first: 0x0B7285, second: 0x15AABF, third: 0x99E9F2)
        case .moved: WrappedPalette(base: 0x05100A, first: 0x087F5B, second: 0x12B886, third: 0xB2F2BB)
        case .person: WrappedPalette(base: 0x12060C, first: 0xA61E4D, second: 0xE64980, third: 0xFCC2D7)
        case .bank: WrappedPalette(base: 0x120A04, first: 0xC2410C, second: 0xF08C00, third: 0xFFE066)
        case .month: WrappedPalette(base: 0x060914, first: 0x1C3FAA, second: 0x4C6EF5, third: 0xA5D8FF)
        case .friends: WrappedPalette(base: 0x120606, first: 0xB02A37, second: 0xFA5252, third: 0xFFC9C9)
        case .kind: WrappedPalette(base: 0x0B0714, first: 0x5F3DC4, second: 0x9775FA, third: 0xE5DBFF)
        case .rank: WrappedPalette(base: 0x110D03, first: 0xB7791F, second: 0xFCC419, third: 0xFFF3BF)
        }
    }
}

/// Soft slanted light in the slide's colours, drifting slowly. Still when it is a picture.
struct WrappedGround: View {
    let palette: WrappedPalette
    var isMoving = true
    @State private var drift = false

    var body: some View {
        GeometryReader { proxy in
            let width = proxy.size.width, height = proxy.size.height
            ZStack {
                Color(hex: palette.base)
                beam(palette.first, opacity: 0.85, width: width * 1.9, height: height * 0.3)
                    .offset(x: width * (drift ? -0.16 : 0.08), y: height * (drift ? -0.3 : -0.22))
                beam(palette.second, opacity: 0.75, width: width * 1.7, height: height * 0.26)
                    .offset(x: width * (drift ? 0.22 : 0.02), y: height * (drift ? 0.12 : 0.2))
                beam(palette.third, opacity: 0.5, width: width * 1.3, height: height * 0.16)
                    .offset(x: width * (drift ? -0.3 : -0.12), y: height * (drift ? 0.36 : 0.3))
            }
            .frame(width: width, height: height)
            .blur(radius: 54)
            // Darker at the top and bottom, where the white words sit.
            .overlay {
                LinearGradient(
                    stops: [
                        .init(color: .black.opacity(0.5), location: 0),
                        .init(color: .black.opacity(0.12), location: 0.32),
                        .init(color: .black.opacity(0.1), location: 0.62),
                        .init(color: .black.opacity(0.62), location: 1),
                    ],
                    startPoint: .top, endPoint: .bottom
                )
            }
            .clipped()
        }
        .animation(.easeInOut(duration: 0.8), value: palette)
        .onAppear {
            guard isMoving else { return }
            withAnimation(.easeInOut(duration: 8).repeatForever(autoreverses: true)) { drift = true }
        }
        .accessibilityHidden(true)
    }

    private func beam(_ color: UInt32, opacity: Double, width: CGFloat, height: CGFloat) -> some View {
        Ellipse()
            .fill(Color(hex: color).opacity(opacity))
            .frame(width: width, height: height)
            .rotationEffect(.degrees(-32))
    }
}
