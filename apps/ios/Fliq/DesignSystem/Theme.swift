import SwiftUI
import UIKit

/// Every colour token has a dark value (the original fliq look) and a light value. They resolve against the
/// current trait collection, so the Appearance setting in Settings switches the whole app at once.
enum Theme {
    static let surface = Color(dark: 0x1A1A1A, light: 0xF2F2F2)
    static let surfaceRaised = Color(dark: 0x242424, light: 0xFFFFFF)
    static let actionBar = Color(dark: 0x1C1C1C, light: 0xF2F2F2)
    static let field = Color(dark: 0x1C1C1C, light: 0xF2F2F2)
    static let hairline = Color(dark: 0x2C2C2C, light: 0xE6E6E6)

    static let textPrimary = Color(dark: 0xFFFFFF, light: 0x0A0A0A)
    static let textSecondary = Color(dark: 0xA3A3A3, light: 0x6B6B6B)
    static let textMuted = Color(dark: 0x8E8E8E, light: 0x787878)
    static let textTertiary = Color(dark: 0x6E6E6E, light: 0x8F8F8F)
    static let textDisabled = Color(dark: 0x5A5A5A, light: 0xB3B3B3)

    // Status colours keep their hue. Light values are a step darker so they still read on white.
    static let confirmed = Color(dark: 0x32B35A, light: 0x23944A)
    static let warning = Color(dark: 0xE8A317, light: 0xB87D06)
    static let danger = Color(dark: 0xE5484D, light: 0xD9363B)

    /// The page itself: black in dark, white in light.
    static let base = Color(dark: 0x000000, light: 0xFFFFFF)
    /// Sheets and other presented panels.
    static let sheet = Color(dark: 0x161616, light: 0xFFFFFF)
    /// A darker sheet used for small info sheets.
    static let sheetDeep = Color(dark: 0x141414, light: 0xFFFFFF)
    /// Row dividers inside cards.
    static let divider = Color(dark: 0x262626, light: 0xE6E6E6)
    /// Disabled outline.
    static let outlineDisabled = Color(dark: 0x333333, light: 0xDDDDDD)
    /// The high-contrast fill for the main action (a white pill in dark, a black pill in light) and what sits on it.
    static let inverse = Color(dark: 0xFFFFFF, light: 0x0A0A0A)
    static let onInverse = Color(dark: 0x000000, light: 0xFFFFFF)
    /// The tint for the main action's Liquid Glass: dense enough that the label keeps strong contrast.
    static let primaryGlassTint = Color(UIColor { traits in
        traits.userInterfaceStyle == .light
            ? UIColor.black.withAlphaComponent(0.85)
            : UIColor.white.withAlphaComponent(0.9)
    })
    /// Recessed and raised panels that were near-black in the dark design.
    static let well = Color(dark: 0x000000, light: 0xF2F2F2)
    static let inset = Color(dark: 0x0E0E0E, light: 0xF2F2F2)
    static let chip = Color(dark: 0x111111, light: 0xEDEDED)
    static let card = Color(dark: 0x1E1E1E, light: 0xF2F2F2)
    static let cardStrong = Color(dark: 0x222222, light: 0xEDEDED)
    /// Link blue and the soft green pill fill.
    static let link = Color(dark: 0x8FB4FF, light: 0x2F6BE0)
    static let confirmedFill = Color(dark: 0x0F2E19, light: 0xE3F4E8)
    static let caution = Color(dark: 0xF5C542, light: 0xB87D06)

    /// A see-through wash of the foreground colour: white in dark, black in light. Used for glass fills, strokes,
    /// pressed states and tracks. Light mode uses a little less, since black on white reads stronger.
    static func wash(_ opacity: Double) -> Color {
        Color(UIColor { traits in
            traits.userInterfaceStyle == .light
                ? UIColor.black.withAlphaComponent(opacity * 0.75)
                : UIColor.white.withAlphaComponent(opacity)
        })
    }

    /// A shade that dims what is behind it (scrims, shadows). Lighter in light mode.
    static func shade(_ opacity: Double) -> Color {
        Color(UIColor { traits in
            UIColor.black.withAlphaComponent(traits.userInterfaceStyle == .light ? opacity * 0.4 : opacity)
        })
    }

    static let glassFill = wash(0.08)
    static let glassStroke = wash(0.12)
    static let pressHalo = wash(0.08)

    static let ground = LinearGradient(
        colors: [Color(dark: 0x171717, light: 0xFFFFFF), Color(dark: 0x0B0B0B, light: 0xFAFAFA), Color(dark: 0x000000, light: 0xF6F6F6)],
        startPoint: .top,
        endPoint: .bottom
    )

    static let onboardingGround = LinearGradient(
        stops: [
            .init(color: Color(dark: 0x121212, light: 0xFFFFFF), location: 0),
            .init(color: Color(dark: 0x080808, light: 0xFBFBFB), location: 0.4),
            .init(color: Color(dark: 0x000000, light: 0xF6F6F6), location: 1),
        ],
        startPoint: .top,
        endPoint: .bottom
    )

    static let brand = RadialGradient(
        colors: [Color(hex: 0xD2C4FF), Color(hex: 0x7158FF), Color(hex: 0x1E2CFF)],
        center: UnitPoint(x: 0.35, y: 0.3),
        startRadius: 0,
        endRadius: 4
    )

    static func hero(_ size: CGFloat = 64) -> Font {
        .system(size: size, weight: .light).monospacedDigit()
    }
}

/// The owner's choice in Settings. System follows the iPhone.
enum Appearance: String, CaseIterable, Identifiable, Sendable {
    case system, light, dark

    static let storageKey = "appearance"

    var id: String { rawValue }

    var title: String {
        switch self {
        case .system: "System"
        case .light: "Light"
        case .dark: "Dark"
        }
    }

    var interfaceStyle: UIUserInterfaceStyle {
        switch self {
        case .system: .unspecified
        case .light: .light
        case .dark: .dark
        }
    }

    /// SwiftUI does not always hand a window back to the system style after `preferredColorScheme(nil)`, and sheets,
    /// alerts and the keyboard read the window, so the window is set directly as well.
    @MainActor
    func applyToWindows() {
        for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
            for window in scene.windows { window.overrideUserInterfaceStyle = interfaceStyle }
        }
    }

    var colorScheme: ColorScheme? {
        switch self {
        case .system: nil
        case .light: .light
        case .dark: .dark
        }
    }
}

extension Color {
    init(hex: UInt32) {
        self.init(
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255
        )
    }

    /// A colour that follows light and dark.
    init(dark: UInt32, light: UInt32) {
        self.init(UIColor { traits in
            UIColor(hex: traits.userInterfaceStyle == .light ? light : dark)
        })
    }
}

extension UIColor {
    convenience init(hex: UInt32) {
        self.init(
            red: CGFloat((hex >> 16) & 0xFF) / 255,
            green: CGFloat((hex >> 8) & 0xFF) / 255,
            blue: CGFloat(hex & 0xFF) / 255,
            alpha: 1
        )
    }
}
