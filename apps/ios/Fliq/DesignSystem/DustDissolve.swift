import SwiftUI
import UIKit

/// Where a line of text has ink, cut into small grains, so it can crumble into dust and come back together.
struct InkGrains: Equatable {
    static let grain: CGFloat = 2

    var cells: [CGPoint] = []
    var size: CGSize = .zero

    /// Draws the text once off screen and keeps every grain that has ink in it.
    @MainActor
    static func of(_ string: String, font: UIFont) -> InkGrains {
        let attributed = NSAttributedString(string: string, attributes: [.font: font, .foregroundColor: UIColor.white])
        let size = attributed.size()
        let width = Int(ceil(size.width)), height = Int(ceil(size.height))
        guard width > 0, height > 0 else { return InkGrains() }
        var pixels = [UInt8](repeating: 0, count: width * height)
        pixels.withUnsafeMutableBytes { buffer in
            guard let context = CGContext(
                data: buffer.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width,
                space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue
            ) else { return }
            context.translateBy(x: 0, y: CGFloat(height))
            context.scaleBy(x: 1, y: -1)
            UIGraphicsPushContext(context)
            attributed.draw(at: .zero)
            UIGraphicsPopContext()
        }
        var cells: [CGPoint] = []
        var y: CGFloat = 0
        while y < CGFloat(height) {
            var x: CGFloat = 0
            while x < CGFloat(width) {
                let px = min(Int(x + grain / 2), width - 1), py = min(Int(y + grain / 2), height - 1)
                if pixels[py * width + px] > 90 { cells.append(CGPoint(x: x, y: y)) }
                x += grain
            }
            y += grain
        }
        return InkGrains(cells: cells, size: size)
    }
}

/// Text that turns to dust as `progress` goes from 0 to 1: the left side lets go first, grains drift right and fade,
/// and going back to 0 puts every grain back where it was. Built for swipe to send, after Plasma-style wallets.
struct DustText: View, Animatable {
    let string: String
    let font: UIFont
    let color: Color
    var progress: Double
    let ink: InkGrains

    /// Room around the text for the dust to travel in.
    static let room = CGSize(width: 150, height: 90)

    nonisolated var animatableData: Double {
        get { progress }
        set { progress = newValue }
    }

    var body: some View {
        Canvas { context, _ in
            let origin = CGPoint(x: Self.room.width * 0.25, y: Self.room.height)
            let text = context.resolve(Text(string).font(Font(font)).foregroundStyle(color))
            let p = CGFloat(progress)
            guard p > 0.001 else {
                context.draw(text, at: origin, anchor: .topLeading)
                return
            }
            let grain = InkGrains.grain
            var kept = Path()
            var flying: [Path] = Array(repeating: Path(), count: 4)
            for (index, cell) in ink.cells.enumerated() {
                let leave = threshold(cell, index: index)
                if p <= leave {
                    kept.addRect(CGRect(x: origin.x + cell.x, y: origin.y + cell.y, width: grain, height: grain))
                    continue
                }
                let age = min((p - leave) / max(1 - leave, 0.15), 1)
                guard age < 1 else { continue }
                let r1 = noise(index, 1), r2 = noise(index, 2), r3 = noise(index, 3)
                let eased = age * age * (3 - 2 * age)
                let speed = 50 + r1 * 110
                let dx = eased * speed * (0.55 + r2 * 0.9)
                let dy = eased * speed * (r3 - 0.55) * 0.9 + sin(age * 6 + r1 * 6) * 3
                let size = grain * (0.6 + r2 * 0.7)
                let rect = CGRect(x: origin.x + cell.x + dx, y: origin.y + cell.y + dy, width: size, height: size)
                flying[min(Int(age * 4), 3)].addRect(rect)
            }
            context.drawLayer { layer in
                layer.clip(to: kept)
                layer.draw(text, at: origin, anchor: .topLeading)
            }
            for (bucket, path) in flying.enumerated() {
                context.fill(path, with: .color(color.opacity(1 - (Double(bucket) + 0.5) / 4)))
            }
        }
        .frame(width: ink.size.width + Self.room.width, height: ink.size.height + Self.room.height * 2)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    /// When a grain lets go: mostly left to right, with enough noise that it crumbles rather than wipes.
    private func threshold(_ cell: CGPoint, index: Int) -> CGFloat {
        let across = ink.size.width > 0 ? cell.x / ink.size.width : 0
        return (across * 0.55 + noise(index, 0) * 0.45) * 0.8
    }

    private func noise(_ index: Int, _ salt: Int) -> CGFloat {
        var x = UInt64(truncatingIfNeeded: index &* 2_654_435_761 &+ salt &* 40_503)
        x ^= x >> 13; x = x &* 0x5bd1e995; x ^= x >> 15
        return CGFloat(x % 10_000) / 10_000
    }
}

/// A light dust that drifts across the screen while everything on it crumbles away.
struct DustField: View, Animatable {
    var progress: Double
    var color: Color = Theme.textPrimary

    nonisolated var animatableData: Double {
        get { progress }
        set { progress = newValue }
    }

    var body: some View {
        Canvas { context, size in
            guard progress > 0.001 else { return }
            var rng = SeededRandom(seed: 7)
            for _ in 0..<260 {
                let x = CGFloat.random(in: 0...size.width, using: &rng)
                let y = CGFloat.random(in: 0...size.height, using: &rng)
                let start = Double.random(in: 0...0.5, using: &rng)
                let drift = CGFloat.random(in: 20...90, using: &rng)
                let dot = CGFloat.random(in: 1...2.4, using: &rng)
                guard progress > start else { continue }
                let age = min((progress - start) / 0.5, 1)
                guard age < 1 else { continue }
                let rect = CGRect(x: x + drift * age, y: y - drift * 0.3 * age, width: dot, height: dot)
                context.fill(Path(rect), with: .color(color.opacity(0.55 * sin(age * .pi))))
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

extension View {
    /// Crumbles away as `progress` reaches 1: fades, softens and drifts right, the way the rest of the screen goes
    /// once the swipe lands.
    func crumbleAway(_ progress: Double) -> some View {
        opacity(1 - progress)
            .blur(radius: progress * 6)
            .offset(x: progress * 18)
            .allowsHitTesting(progress < 0.01)
    }
}
