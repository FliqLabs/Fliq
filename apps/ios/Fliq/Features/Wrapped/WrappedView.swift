import SwiftUI

/// Where the story is. Its own object, so the bar that fills thirty times a second redraws alone.
@MainActor
@Observable
final class WrappedPlayer {
    var index = 0
    /// How far through the slide on screen, 0 to 1.
    var progress = 0.0
    var isPaused = false
    /// A finger is down: the story waits while it is.
    var isHeld = false
    /// False on the cover until Play, so the first slide waits for the reader.
    var hasStarted = false
}

/// fliq Wrapped: the year as a story of receipts. Tap the right side for the next, the left for the one before,
/// hold to stop, pull down to leave. Every slide can be sent as a picture.
struct WrappedView: View {
    let story: WrappedStory
    @State private var player = WrappedPlayer()
    @State private var isSharing = false
    @Environment(\.dismiss) private var dismiss

    /// Seconds a slide stays before the next one comes.
    static let dwell = 6.5
    /// The height the layout is drawn for. A shorter screen gets the same layout, a little smaller.
    private static let designHeight: CGFloat = 760

    private var slide: WrappedStory.Slide { story.slides[min(player.index, story.slides.count - 1)] }
    private var isLast: Bool { player.index >= story.slides.count - 1 }
    private var isTicking: Bool { player.hasStarted && !player.isPaused && !player.isHeld && !isSharing && !isLast }

    var body: some View {
        ZStack {
            WrappedGround(palette: .of(slide.scene)).ignoresSafeArea()
            touches
            GeometryReader { proxy in
                let scale = min(1, proxy.size.height / Self.designHeight)
                VStack(spacing: 0) {
                    WrappedBar(count: story.slides.count, player: player)
                        .padding(.top, 10)
                    controls.padding(.top, 14)
                    WrappedPage(slide: slide, story: story)
                        .id(slide.id)
                        .transition(.asymmetric(insertion: .opacity, removal: .opacity.combined(with: .scale(scale: 0.97))))
                        .allowsHitTesting(false)
                        .padding(.top, 4)
                    actions.padding(.top, 30)
                    Spacer(minLength: 12)
                    WrappedFooter(year: story.year)
                        .allowsHitTesting(false)
                        .padding(.bottom, 10)
                }
                .padding(.horizontal, 24)
                .frame(width: proxy.size.width / scale, height: proxy.size.height / scale)
                .scaleEffect(scale, anchor: .topLeading)
            }
        }
        .environment(\.colorScheme, .dark)
        .task(id: isTicking) { await run() }
        .sensoryFeedback(.selection, trigger: player.index)
    }

    /// Advances the slide on screen while nothing is holding the story.
    private func run() async {
        guard isTicking else { return }
        let clock = ContinuousClock()
        var last = clock.now
        while !Task.isCancelled {
            try? await Task.sleep(for: .milliseconds(32))
            if Task.isCancelled { return }
            let now = clock.now
            player.progress += (now - last) / .seconds(Self.dwell)
            last = now
            if player.progress >= 1 { go(1) }
        }
    }

    private func go(_ step: Int) {
        let next = player.index + step
        guard story.slides.indices.contains(next) else {
            // Back on the first slide starts it again; forward on the last one stays.
            if step < 0 { player.progress = 0 }
            return
        }
        withAnimation(.smooth(duration: 0.4)) { player.index = next }
        player.progress = 0
        player.isPaused = false
        if next > 0 { player.hasStarted = true }
    }

    /// The whole screen under the buttons: taps move the story, a hold stops it, a pull down closes it.
    private var touches: some View {
        GeometryReader { proxy in
            Color.clear
                .contentShape(Rectangle())
                .onTapGesture(coordinateSpace: .local) { point in
                    go(point.x < proxy.size.width * 0.3 ? -1 : 1)
                }
                .onLongPressGesture(minimumDuration: 0.25, perform: {}, onPressingChanged: { player.isHeld = $0 })
                .simultaneousGesture(DragGesture(minimumDistance: 40).onEnded { drag in
                    if drag.translation.height > 90, abs(drag.translation.width) < 80 { dismiss() }
                })
        }
        .ignoresSafeArea()
        .accessibilityElement()
        .accessibilityLabel("Slide \(player.index + 1) of \(story.slides.count)")
        .accessibilityAdjustableAction { direction in
            go(direction == .increment ? 1 : -1)
        }
    }

    private var controls: some View {
        HStack(spacing: 8) {
            Spacer()
            if player.hasStarted, !isLast {
                round(player.isPaused ? "play.fill" : "pause.fill", label: player.isPaused ? "Play" : "Pause") { player.isPaused.toggle() }
            }
            round("xmark", label: "Close") { dismiss() }
                .accessibilityIdentifier("wrapped.close")
        }
        .frame(height: 38)
    }

    private func round(_ symbol: String, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 13, weight: .bold))
                .foregroundStyle(.white)
                .frame(width: 38, height: 38)
                .background(.black.opacity(0.28), in: Circle())
                .contentShape(Circle())
        }
        .buttonStyle(.pressable(scale: 0.9))
        .accessibilityLabel(label)
    }

    @ViewBuilder
    private var actions: some View {
        switch slide.scene {
        case .cover:
            Button("Play my year") { go(1) }
                .buttonStyle(WrappedButtonStyle())
                .accessibilityIdentifier("wrapped.play")
        case .summary:
            HStack(spacing: 12) {
                Button("Share this") { share() }.buttonStyle(WrappedButtonStyle())
                Button("Back to fliq") { dismiss() }.buttonStyle(WrappedButtonStyle(isFilled: false))
            }
        default:
            Button("Share this") { share() }
                .buttonStyle(WrappedButtonStyle())
                .accessibilityIdentifier("wrapped.share")
        }
    }

    /// The picture is drawn the moment Share is tapped, so the share sheet opens with it and nobody waits.
    private func share() {
        guard let picture = try? WrappedPictures.picture(of: slide, in: story) else { return }
        isSharing = WrappedPictures.present([picture, WrappedPictures.caption(story)]) { isSharing = false }
    }
}

/// One short line per slide across the top. Slides already seen are full, the one on screen fills as it plays.
private struct WrappedBar: View {
    let count: Int
    let player: WrappedPlayer

    var body: some View {
        HStack(spacing: 4) {
            ForEach(0..<count, id: \.self) { index in
                let filled = index < player.index ? 1 : index == player.index ? min(max(player.progress, 0), 1) : 0
                Capsule()
                    .fill(.white.opacity(0.28))
                    .overlay(alignment: .leading) {
                        GeometryReader { proxy in
                            Capsule().fill(.white).frame(width: proxy.size.width * filled)
                        }
                    }
                    .clipShape(Capsule())
                    .frame(height: 3)
            }
        }
        .accessibilityHidden(true)
    }
}

/// White for the main action, an outline for the quiet one. Always the same on the coloured ground, light or dark.
private struct WrappedButtonStyle: ButtonStyle {
    var isFilled = true

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 16, weight: .semibold))
            .foregroundStyle(isFilled ? Color.black : Color.white)
            .padding(.horizontal, 26)
            .frame(height: 50)
            .background {
                if isFilled { Capsule().fill(.white) } else { Capsule().strokeBorder(.white.opacity(0.7), lineWidth: 1.2) }
            }
            .contentShape(Capsule())
            .scaleEffect(configuration.isPressed ? 0.96 : 1)
            .animation(.spring(response: 0.3, dampingFraction: 0.65), value: configuration.isPressed)
            .sensoryFeedback(.impact(weight: .light), trigger: configuration.isPressed) { _, pressed in pressed }
    }
}

/// The picture on the Home card: two small receipts, the front one with the year on it, floating a little.
struct WrappedArt: View {
    let year: Int
    var isRunning = true
    @State private var lifted = false

    var body: some View {
        ZStack {
            Ellipse()
                .fill(Color(hex: 0x7158FF).opacity(0.55))
                .frame(width: 110, height: 70)
                .blur(radius: 26)
            slip.rotationEffect(.degrees(-13)).offset(x: -18, y: 6).opacity(0.55)
            slip
                .overlay(alignment: .top) {
                    VStack(alignment: .leading, spacing: 5) {
                        Circle().fill(Theme.brand).frame(width: 7, height: 7)
                        Text(String(year)).font(.system(size: 15, weight: .bold)).tracking(-0.4).foregroundStyle(WrappedTicket.ink)
                        Capsule().fill(WrappedTicket.hairline).frame(width: 34, height: 4)
                        Capsule().fill(WrappedTicket.hairline).frame(width: 22, height: 4)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 9)
                    .padding(.top, 9)
                }
                .rotationEffect(.degrees(7))
                .offset(x: 12, y: lifted ? -3 : 3)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .trailing)
        .padding(.trailing, 30)
        .onChange(of: isRunning, initial: true) { _, running in
            if running {
                withAnimation(.easeInOut(duration: 2.2).repeatForever(autoreverses: true)) { lifted = true }
            } else {
                withAnimation(.easeOut(duration: 0.3)) { lifted = false }
            }
        }
        .accessibilityHidden(true)
    }

    private var slip: some View {
        RoundedRectangle(cornerRadius: 9, style: .continuous)
            .fill(.white)
            .frame(width: 56, height: 74)
            .shadow(color: .black.opacity(0.22), radius: 6, y: 3)
    }
}

#Preview {
    if let wrapped: Wrapped = try? FixtureClient().load("wrapped.year") {
        WrappedView(story: WrappedStory(wrapped, account: "@olien"))
    }
}
