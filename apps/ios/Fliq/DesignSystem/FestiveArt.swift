import SwiftUI

// The Christmas artwork (24 Dec 2026), all drawn in code: falling snow, a string of lights, a Santa hat and a pine
// garland. Nothing here knows about the app, so each piece can sit on any screen. Festive.swift decides when.

/// The same numbers every launch, so the snow and the garland never jump between redraws.
private struct Dice {
    private var state: UInt64

    init(_ seed: UInt64) { state = seed &+ 0x9E37_79B9_7F4A_7C15 }

    /// 0 to 1.
    mutating func roll() -> Double {
        state &+= 0x9E37_79B9_7F4A_7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
        z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
        z ^= z >> 31
        return Double(z >> 11) / Double(1 << 53)
    }

    mutating func roll(_ range: ClosedRange<Double>) -> Double {
        range.lowerBound + roll() * (range.upperBound - range.lowerBound)
    }
}

// MARK: Snow

/// Snow falling through whatever it is laid over. Near flakes are bigger, brighter and faster than far ones, and one
/// in eight is a small crystal that turns as it falls. Stands still with Reduce Motion.
struct Snowfall: View {
    var count = 34
    var tint: Color = .white
    var isRunning = true
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 30, paused: reduceMotion || !isRunning)) { timeline in
            Canvas { context, size in
                let time = reduceMotion ? 0 : timeline.date.timeIntervalSinceReferenceDate
                for flake in Self.flakes.prefix(count) { flake.draw(in: &context, size: size, at: time, tint: tint) }
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    private static let flakes: [Flake] = {
        var dice = Dice(1225)
        return (0..<72).map { index in
            let depth = dice.roll()
            return Flake(
                x: dice.roll(), phase: dice.roll(), depth: depth, sway: dice.roll(5...16), swaySpeed: dice.roll(0.35...0.9),
                swayPhase: dice.roll(0...6.28), isCrystal: index % 8 == 3, spin: dice.roll(-0.5...0.5)
            )
        }
    }()

    private struct Flake {
        let x, phase, depth, sway, swaySpeed, swayPhase: Double
        let isCrystal: Bool
        let spin: Double

        func draw(in context: inout GraphicsContext, size: CGSize, at time: Double, tint: Color) {
            let margin = 12.0
            let run = size.height + margin * 2
            guard run > 0, size.width > 0 else { return }
            let speed = 14 + depth * 26
            let y = (phase * run + time * speed).truncatingRemainder(dividingBy: run) - margin
            let x = x * size.width + sin(time * swaySpeed + swayPhase) * sway
            let radius = isCrystal ? 3.4 + depth * 2.2 : 0.9 + depth * 1.9
            // Flakes fade in at the top and out toward the bottom, so none pops at an edge.
            let edge = min(1, max(0, (y + margin) / 28)) * min(1, max(0, (size.height + margin - y) / 44))
            let opacity = (0.28 + depth * 0.6) * edge
            if isCrystal {
                var path = Path()
                let turn = time * spin
                for arm in 0..<3 {
                    let angle = turn + Double(arm) * .pi / 3
                    let dx = cos(angle) * radius, dy = sin(angle) * radius
                    path.move(to: CGPoint(x: x - dx, y: y - dy))
                    path.addLine(to: CGPoint(x: x + dx, y: y + dy))
                }
                context.stroke(path, with: .color(tint.opacity(opacity * 0.9)), style: StrokeStyle(lineWidth: 1, lineCap: .round))
            } else {
                let box = CGRect(x: x - radius, y: y - radius, width: radius * 2, height: radius * 2)
                context.fill(Path(ellipseIn: box), with: .color(tint.opacity(opacity)))
            }
        }
    }
}

// MARK: Lights

/// A string of coloured lights hung in scallops across the top of a screen. Each bulb glows and dims on its own
/// slow beat. Steady with Reduce Motion.
struct FairyLights: View {
    /// How far the wire dips between two pegs.
    var sag: CGFloat = 9
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    static let height: CGFloat = 30
    private static let colors: [Color] = [
        Color(red: 0.94, green: 0.33, blue: 0.31), Color(red: 0.98, green: 0.78, blue: 0.27), Color(red: 0.25, green: 0.78, blue: 0.42),
        Color(red: 0.38, green: 0.62, blue: 1.0), Color(red: 0.96, green: 0.48, blue: 0.74),
    ]

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 15, paused: reduceMotion)) { timeline in
            Canvas { context, size in
                draw(in: &context, size: size, at: reduceMotion ? 0 : timeline.date.timeIntervalSinceReferenceDate)
            }
        }
        .frame(height: Self.height)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    private func draw(in context: inout GraphicsContext, size: CGSize, at time: Double) {
        let spans = max(3, Int((size.width / 112).rounded()))
        let span = (size.width + 24) / CGFloat(spans)
        let top: CGFloat = 3
        func wireY(_ x: CGFloat) -> CGFloat {
            let along = (x + 12).truncatingRemainder(dividingBy: span) / span
            return top + sag * 4 * along * (1 - along)
        }
        var wire = Path()
        wire.move(to: CGPoint(x: -12, y: top))
        for index in 0..<spans {
            let start = -12 + CGFloat(index) * span
            wire.addQuadCurve(to: CGPoint(x: start + span, y: top), control: CGPoint(x: start + span / 2, y: top + sag * 2))
        }
        context.stroke(wire, with: .color(Color(white: 0.42).opacity(0.9)), lineWidth: 1)

        let perSpan = 4
        var number = 0
        for index in 0..<spans {
            for slot in 0..<perSpan {
                let x = -12 + (CGFloat(index) + (CGFloat(slot) + 0.5) / CGFloat(perSpan)) * span
                let y = wireY(x)
                let color = Self.colors[number % Self.colors.count]
                let beat = 0.5 + 0.5 * sin(time * (0.9 + Double(number % 4) * 0.23) + Double(number) * 1.7)
                let glow = 0.55 + 0.45 * beat
                let center = CGPoint(x: x, y: y + 8)
                context.fill(
                    Path(ellipseIn: CGRect(x: center.x - 13, y: center.y - 13, width: 26, height: 26)),
                    with: .radialGradient(Gradient(colors: [color.opacity(0.42 * glow), color.opacity(0)]), center: center, startRadius: 0, endRadius: 13)
                )
                // The cap that grips the wire, then the bulb hanging from it.
                context.fill(Path(roundedRect: CGRect(x: x - 1.6, y: y - 0.5, width: 3.2, height: 3.6), cornerRadius: 0.8), with: .color(Color(white: 0.3)))
                let bulb = Path(ellipseIn: CGRect(x: x - 3, y: y + 3, width: 6, height: 9))
                context.fill(bulb, with: .color(color.opacity(0.62 + 0.38 * glow)))
                context.fill(Path(ellipseIn: CGRect(x: x - 1.7, y: y + 4.6, width: 1.8, height: 3)), with: .color(.white.opacity(0.5 * glow)))
                number += 1
            }
        }
    }
}

// MARK: Santa hat

/// A Santa hat to sit on an avatar: red cap flopped to the right, white brim and bobble. Its frame is square; the
/// caller tilts and places it.
struct SantaHat: View {
    var body: some View {
        Canvas { context, size in
            let unit = min(size.width, size.height)
            func point(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: x * unit, y: y * unit) }
            var cap = Path()
            cap.move(to: point(0.14, 0.72))
            cap.addCurve(to: point(0.56, 0.12), control1: point(0.14, 0.42), control2: point(0.32, 0.14))
            cap.addCurve(to: point(0.93, 0.56), control1: point(0.80, 0.10), control2: point(0.94, 0.32))
            cap.addCurve(to: point(0.72, 0.44), control1: point(0.88, 0.48), control2: point(0.80, 0.42))
            cap.addCurve(to: point(0.78, 0.72), control1: point(0.76, 0.52), control2: point(0.78, 0.62))
            cap.closeSubpath()
            let red = Gradient(colors: [Color(red: 0.93, green: 0.22, blue: 0.22), Color(red: 0.74, green: 0.10, blue: 0.14)])
            context.fill(cap, with: .linearGradient(red, startPoint: point(0.2, 0.15), endPoint: point(0.8, 0.8)))
            // A fold where the tip flops over.
            var fold = Path()
            fold.move(to: point(0.72, 0.44))
            fold.addCurve(to: point(0.60, 0.30), control1: point(0.68, 0.38), control2: point(0.64, 0.33))
            context.stroke(fold, with: .color(Color.black.opacity(0.16)), style: StrokeStyle(lineWidth: unit * 0.025, lineCap: .round))

            let bobble = CGRect(x: 0.80 * unit, y: 0.50 * unit, width: 0.20 * unit, height: 0.20 * unit)
            context.fill(Path(ellipseIn: bobble.offsetBy(dx: 0, dy: unit * 0.015)), with: .color(Color.black.opacity(0.14)))
            context.fill(Path(ellipseIn: bobble), with: .color(.white))

            let brim = CGRect(x: 0.04 * unit, y: 0.66 * unit, width: 0.84 * unit, height: 0.22 * unit)
            context.fill(Path(roundedRect: brim.offsetBy(dx: 0, dy: unit * 0.02), cornerRadius: unit * 0.11), with: .color(Color.black.opacity(0.16)))
            let fur = Gradient(colors: [.white, Color(red: 0.90, green: 0.92, blue: 0.95)])
            context.fill(Path(roundedRect: brim, cornerRadius: unit * 0.11), with: .linearGradient(fur, startPoint: brim.origin, endPoint: CGPoint(x: brim.minX, y: brim.maxY)))
        }
        .aspectRatio(1, contentMode: .fit)
        .accessibilityHidden(true)
    }
}

extension View {
    /// Puts a Santa hat on a round avatar of the given size, tipped back on the top left.
    func santaHat(_ on: Bool, avatar size: CGFloat) -> some View {
        overlay(alignment: .topLeading) {
            if on {
                SantaHat()
                    .frame(width: size * 0.78, height: size * 0.78)
                    .rotationEffect(.degrees(-24))
                    .offset(x: -size * 0.16, y: -size * 0.40)
                    .allowsHitTesting(false)
            }
        }
    }
}

// MARK: Garland

/// A pine garland along the top edge of a card: needles, a few red and gold baubles, and a red bow in the middle.
/// It hangs a little over the corners, as a real one would.
struct Garland: View {
    static let height: CGFloat = 30

    var body: some View {
        Canvas { context, size in
            var dice = Dice(2412)
            let dark = Color(red: 0.10, green: 0.36, blue: 0.20)
            let mid = Color(red: 0.16, green: 0.50, blue: 0.27)
            let light = Color(red: 0.30, green: 0.64, blue: 0.36)
            let line: CGFloat = 11
            func dip(_ x: CGFloat) -> CGFloat {
                // Three shallow swags across the width.
                let along = (x / size.width * 3).truncatingRemainder(dividingBy: 1)
                return line + 5 * 4 * along * (1 - along)
            }
            // The branch itself, so the garland reads as one full rope and not loose needles.
            var branch = Path()
            branch.move(to: CGPoint(x: 0, y: dip(0)))
            for step in stride(from: CGFloat(4), through: size.width, by: 4) { branch.addLine(to: CGPoint(x: step, y: dip(step))) }
            context.stroke(branch, with: .color(dark), style: StrokeStyle(lineWidth: 8, lineCap: .round, lineJoin: .round))
            // Needles: short strokes fanned along the line, drawn back to front so the light ones sit on top.
            for (color, width, count) in [(dark, 2.4, 1.0), (mid, 2.0, 1.0), (light, 1.4, 0.55)] {
                var needles = Path()
                let total = Int(size.width / 2.3 * count)
                for index in 0..<total {
                    let x = CGFloat(index) / CGFloat(max(1, total - 1)) * size.width + CGFloat(dice.roll(-2...2))
                    let y = dip(x) + CGFloat(dice.roll(-2.5...2.5))
                    let lean = CGFloat(dice.roll(-1.0...1.0))
                    let length = CGFloat(dice.roll(5...9))
                    let down: CGFloat = dice.roll() < 0.62 ? 1 : -1
                    needles.move(to: CGPoint(x: x, y: y))
                    needles.addLine(to: CGPoint(x: x + lean * length * 0.8, y: y + down * length * (1 - abs(lean) * 0.45)))
                }
                context.stroke(needles, with: .color(color), style: StrokeStyle(lineWidth: width, lineCap: .round))
            }
            // Baubles between the swags, never under the bow.
            let red = Color(red: 0.90, green: 0.22, blue: 0.24)
            let gold = Color(red: 0.96, green: 0.76, blue: 0.28)
            let places: [(CGFloat, Color, CGFloat)] = [
                (0.07, red, 4.6), (0.19, .white, 3.6), (0.30, gold, 4.2), (0.40, red, 3.8), (0.61, gold, 3.8), (0.71, red, 4.4), (0.82, .white, 3.6),
                (0.93, red, 4.6),
            ]
            for (at, color, radius) in places {
                let x = at * size.width
                let center = CGPoint(x: x, y: dip(x) + 7)
                let box = CGRect(x: center.x - radius, y: center.y - radius, width: radius * 2, height: radius * 2)
                context.fill(Path(ellipseIn: box.offsetBy(dx: 0, dy: 1)), with: .color(.black.opacity(0.22)))
                context.fill(Path(ellipseIn: box), with: .color(color))
                let shine = CGRect(x: center.x - radius * 0.55, y: center.y - radius * 0.6, width: radius * 0.6, height: radius * 0.6)
                context.fill(Path(ellipseIn: shine), with: .color(.white.opacity(color == .white ? 0 : 0.5)))
            }
            // The bow: two loops, two tails and a knot.
            let knot = CGPoint(x: size.width / 2, y: dip(size.width / 2) + 2)
            let ribbon = Color(red: 0.86, green: 0.16, blue: 0.20)
            let shade = Color(red: 0.66, green: 0.09, blue: 0.14)
            for side in [-1.0, 1.0] as [CGFloat] {
                var tail = Path()
                tail.move(to: knot)
                tail.addLine(to: CGPoint(x: knot.x + side * 5, y: knot.y + 15))
                tail.addLine(to: CGPoint(x: knot.x + side * 9, y: knot.y + 11.5))
                tail.addLine(to: CGPoint(x: knot.x + side * 11, y: knot.y + 13))
                tail.addLine(to: CGPoint(x: knot.x + side * 3, y: knot.y))
                tail.closeSubpath()
                context.fill(tail, with: .color(shade))
                var loop = Path()
                loop.move(to: knot)
                loop.addCurve(
                    to: CGPoint(x: knot.x + side * 15, y: knot.y + 1), control1: CGPoint(x: knot.x + side * 5, y: knot.y - 10),
                    control2: CGPoint(x: knot.x + side * 16, y: knot.y - 9)
                )
                loop.addCurve(to: knot, control1: CGPoint(x: knot.x + side * 15, y: knot.y + 8), control2: CGPoint(x: knot.x + side * 5, y: knot.y + 6))
                context.fill(loop, with: .color(ribbon))
            }
            context.fill(Path(ellipseIn: CGRect(x: knot.x - 3.2, y: knot.y - 3.4, width: 6.4, height: 6.8)), with: .color(shade))
        }
        .frame(height: Self.height)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}
