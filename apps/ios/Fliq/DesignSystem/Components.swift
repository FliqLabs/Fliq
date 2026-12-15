import SwiftUI

/// The 54pt outlined button from App v5. `filled` is the white final action (Confirm).
struct PrimaryButtonStyle: ButtonStyle {
    var filled = false
    var capsule = false
    /// Liquid glass with no outline, for actions that sit over content (Done, I've sent it).
    var glass = false
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        let shape = RoundedRectangle(cornerRadius: capsule ? 27 : 14)
        return configuration.label
            .font(.system(size: 16, weight: .medium))
            .frame(maxWidth: .infinity, minHeight: 54)
            .foregroundStyle(foreground)
            // Without this only the words are tappable: the outlined button has a clear background, and the glass
            // behind it takes touches for its own shimmer. The whole button must answer the first tap.
            .contentShape(shape)
            .background {
                if glass && isEnabled {
                    Color.clear.fliqGlass(shape, tint: Color.white.opacity(0.12), interactive: true)
                } else if filled && isEnabled {
                    shape.fill(Color.white)
                } else if isEnabled {
                    Color.clear.fliqGlass(shape, interactive: true)
                }
            }
            .overlay {
                if (!filled && !glass) || !isEnabled {
                    shape.strokeBorder(isEnabled ? Color.white.opacity(0.35) : Color(hex: 0x333333))
                }
            }
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .animation(.spring(response: 0.3, dampingFraction: 0.65), value: configuration.isPressed)
            .sensoryFeedback(.impact(weight: .light), trigger: configuration.isPressed) { _, pressed in pressed }
    }

    private var foreground: Color {
        guard isEnabled else { return Theme.textDisabled }
        return filled && !glass ? .black : Theme.textPrimary
    }
}

/// The big light numeral with its smaller currency symbol, used on every money screen.
struct HeroAmount: View {
    let symbol: String
    let value: String
    var size: CGFloat = 64

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 4) {
            Text(symbol)
                .font(.system(size: size * 0.47, weight: .light))
                .foregroundStyle(Theme.textSecondary)
            Text(value)
                .font(Theme.hero(size))
                .tracking(-size * 0.03)
                .foregroundStyle(Theme.textPrimary)
                .contentTransition(.numericText())
        }
        .animation(.snappy(duration: 0.35), value: value)
        .accessibilityElement(children: .combine)
    }
}

/// The grouped card of label and value rows (Quote, Paid, Details).
struct DetailCard<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        VStack(spacing: 0) { content }
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 16))
            .clipShape(RoundedRectangle(cornerRadius: 16))
    }
}

struct DetailRow<Value: View>: View {
    let label: String
    var isLast = false
    @ViewBuilder let value: Value

    var body: some View {
        HStack {
            Text(label).foregroundStyle(Theme.textSecondary)
            Spacer()
            value.fontWeight(.medium).monospacedDigit()
        }
        .font(.system(size: 15))
        .padding(.horizontal, 16)
        .padding(.vertical, 15)
        .overlay(alignment: .bottom) {
            if !isLast { Rectangle().fill(Color(hex: 0x262626)).frame(height: 1) }
        }
    }
}

extension DetailRow where Value == Text {
    init(_ label: String, _ value: String, isLast: Bool = false) {
        self.label = label
        self.isLast = isLast
        self.value = Text(value)
    }
}

extension View {
    /// The dark gradient ground every pushed screen uses, with the brand aurora on top when given.
    func fliqScreen(_ title: String = "", ground: LinearGradient = Theme.ground, aurora: Aurora? = nil) -> some View {
        frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .padding(.horizontal, 16)
            .background {
                ZStack(alignment: .top) {
                    ground
                    aurora
                }
                .ignoresSafeArea()
            }
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(.hidden, for: .navigationBar)
    }
}
