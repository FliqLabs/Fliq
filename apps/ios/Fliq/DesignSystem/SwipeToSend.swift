import SwiftUI

/// Slide to send, the way Revolut and Coinbase confirm a payment: the thumb travels to the end, a light tap of haptics
/// says it caught, and the action starts there, so Face ID appears as the swipe finishes. While it works the thumb
/// stays at the end with a spinner. When it stops working without succeeding, the thumb slides back for another go.
struct SwipeToSend: View {
    let title: String
    var workingTitle = "Sending"
    var isWorking: Bool
    var isEnabled = true
    /// How far the thumb has travelled, 0 to 1, for screens that react to the swipe (the amount turning to dust).
    var progress: Binding<Double>?
    let action: () -> Void

    @State private var offset: CGFloat = 0
    @State private var caught = false
    @GestureState private var dragging = false

    private let height: CGFloat = 60
    private let inset: CGFloat = 5

    var body: some View {
        GeometryReader { geometry in
            let thumb = height - inset * 2
            let travel = max(geometry.size.width - thumb - inset * 2, 1)
            // While it sends the thumb stays at the end, even if the screen redraws this control.
            let shown = isWorking ? travel : offset
            let progress = min(max(shown / travel, 0), 1)
            ZStack(alignment: .leading) {
                // Liquid glass track; a soft light trail follows the thumb and the words melt away under it.
                Color.clear.fliqGlass(Capsule())
                Capsule()
                    .fill(LinearGradient(
                        colors: [Color.white.opacity(0.06), Color.white.opacity(0.16 + 0.22 * Double(progress))],
                        startPoint: .leading, endPoint: .trailing
                    ))
                    .frame(width: shown + thumb + inset * 2)
                    .opacity(isEnabled ? 1 : 0)
                Text(isWorking || caught ? workingTitle : title)
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Theme.textPrimary.opacity(isEnabled ? Double(1 - progress) : 0.4))
                    .blur(radius: Double(progress) * 4)
                    .frame(maxWidth: .infinity)
                    .padding(.leading, thumb)
                    .contentTransition(.opacity)
                ZStack {
                    Circle().fill(isEnabled ? Color.white : Color.white.opacity(0.2))
                    if isWorking || caught {
                        ProgressView().tint(.black)
                    } else {
                        Image(systemName: "arrow.right").font(.system(size: 18, weight: .bold))
                            .foregroundStyle(isEnabled ? Color.black : Theme.textTertiary)
                    }
                }
                .frame(width: thumb, height: thumb)
                .scaleEffect(dragging ? 1.06 : 1)
                .animation(.spring(response: 0.3, dampingFraction: 0.6), value: dragging)
                .offset(x: inset + shown)
                .highPriorityGesture(drag(travel: travel))
            }
            .onChange(of: isWorking) { _, working in
                if !working { reset() }
            }
        }
        .frame(height: height)
        // Touches stay here even while it can't send, so a swipe on it never reaches the swipe-back gesture behind.
        .contentShape(Capsule())
        .sensoryFeedback(.impact(weight: .medium), trigger: caught) { _, now in now }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(title)
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { if isEnabled, !isWorking { action() } }
    }

    private func drag(travel: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 0)
            .updating($dragging) { _, state, _ in state = true }
            .onChanged { value in
                guard isEnabled, !isWorking, !caught else { return }
                offset = min(max(value.translation.width, 0), travel)
                progress?.wrappedValue = Double(offset / travel)
            }
            .onEnded { _ in
                guard isEnabled, !isWorking, !caught else { return }
                if offset >= travel * 0.85 {
                    withAnimation(.snappy(duration: 0.15)) {
                        offset = travel
                        progress?.wrappedValue = 1
                    }
                    caught = true
                    action()
                    // The action may finish (or be cancelled) before isWorking ever turns true.
                    Task { @MainActor in
                        try? await Task.sleep(for: .milliseconds(400))
                        if !isWorking { reset() }
                    }
                } else {
                    reset()
                }
            }
    }

    private func reset() {
        caught = false
        withAnimation(.spring(duration: 0.5, bounce: 0.15)) {
            offset = 0
            progress?.wrappedValue = 0
        }
    }
}
