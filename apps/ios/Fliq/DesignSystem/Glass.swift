import SwiftUI

extension View {
    /// Liquid Glass on iOS 26 and later; the flat App v5 surface before that.
    /// `interactive` lets the glass react to touch (it swells and lights up under the finger).
    @ViewBuilder
    func fliqGlass<S: Shape>(_ shape: S, tint: Color? = nil, interactive: Bool = false) -> some View {
        if #available(iOS 26.0, *) {
            glassEffect(.regular.tint(tint).interactive(interactive), in: shape)
        } else {
            background(tint?.opacity(0.25) ?? Color.white.opacity(0.08), in: shape)
                .overlay(shape.stroke(Color.white.opacity(0.12)))
        }
    }

    /// Ties two glass shapes together so they blend and morph into each other as they move.
    @ViewBuilder
    func fliqGlassID<ID: Hashable & Sendable>(_ id: ID, in namespace: Namespace.ID) -> some View {
        if #available(iOS 26.0, *) {
            glassEffectID(id, in: namespace)
        } else {
            self
        }
    }
}

/// Groups glass shapes so nearby ones merge like drops of liquid. A plain stack before iOS 26.
struct FliqGlassContainer<Content: View>: View {
    var spacing: CGFloat = 12
    @ViewBuilder let content: Content

    var body: some View {
        if #available(iOS 26.0, *) {
            GlassEffectContainer(spacing: spacing) { content }
        } else {
            content
        }
    }
}

/// A soft spring press with a light tap of haptics, for anything that should feel physical.
struct PressableStyle: ButtonStyle {
    var scale: CGFloat = 0.94

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? scale : 1)
            .animation(.spring(response: 0.28, dampingFraction: 0.6), value: configuration.isPressed)
            .sensoryFeedback(.selection, trigger: configuration.isPressed) { _, pressed in pressed }
    }
}

extension ButtonStyle where Self == PressableStyle {
    static var pressable: PressableStyle { PressableStyle() }
    static func pressable(scale: CGFloat) -> PressableStyle { PressableStyle(scale: scale) }
}

extension View {
    /// Marks a tappable row as the place the next screen zooms out of (iOS 18 and later).
    @ViewBuilder
    func fliqZoomSource<ID: Hashable>(_ id: ID, in namespace: Namespace.ID?) -> some View {
        if #available(iOS 18.0, *), let namespace {
            matchedTransitionSource(id: id, in: namespace) { $0.clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous)) }
        } else {
            self
        }
    }

    /// Opens this screen by zooming out of the row marked with the same id, and shrinks back into it on the way back.
    @ViewBuilder
    func fliqZoomTransition<ID: Hashable>(_ id: ID, in namespace: Namespace.ID?) -> some View {
        if #available(iOS 18.0, *), let namespace {
            navigationTransition(.zoom(sourceID: id, in: namespace))
        } else {
            self
        }
    }

    /// Rises and fades in once, a beat after the one before it, so a list settles into place instead of popping.
    func fliqRiseIn(_ shown: Bool, index: Int) -> some View {
        opacity(shown ? 1 : 0)
            .offset(y: shown ? 0 : 14)
            .animation(.spring(response: 0.42, dampingFraction: 0.82).delay(Double(min(index, 10)) * 0.025), value: shown)
    }
}

/// Shakes sideways when `trigger` changes, the iOS way of saying "that didn't work".
struct Shake: GeometryEffect {
    var travel: CGFloat = 7
    var animatableData: CGFloat

    func effectValue(size: CGSize) -> ProjectionTransform {
        ProjectionTransform(CGAffineTransform(translationX: travel * sin(animatableData * .pi * 4), y: 0))
    }
}
