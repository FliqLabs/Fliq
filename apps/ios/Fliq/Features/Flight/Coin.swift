import SwiftUI

/// What a coin has struck on its side: a stablecoin's logo, or a currency's symbol on silver.
enum CoinFace: Hashable {
    case token(String)
    case cash(String)

    /// The edge of the coin, dark at both ends and light in the middle, so a flat shape reads as round.
    fileprivate var edge: [Color] {
        switch self {
        case .token("USDT"): [Color(hex: 0x063F3F), Color(hex: 0x0C8686), Color(hex: 0x053333)]
        case .token: [Color(hex: 0x10275A), Color(hex: 0x2F60B4), Color(hex: 0x0D2049)]
        case .cash: [Color(hex: 0x55585E), Color(hex: 0xADB0B6), Color(hex: 0x484B51)]
        }
    }
}

/// A coin in space, drawn flat: where it is, and how it is turned. `pitch` leans it back (0 faces the viewer, a quarter
/// turn is edge on), `yaw` spins it around its upright axis and `roll` tips it in the plane of the screen.
struct Coin {
    var center: CGPoint
    var radius: CGFloat
    var pitch: Double = 0
    var yaw: Double = 0
    var roll: Double = 0
    /// Turns what is struck on the coin, the way a wheel turns: for a coin rolling along on its edge.
    var turn: Double = 0
    var front: CoinFace
    /// Seen once the coin has spun past its edge.
    var back: CoinFace?
    var thickness: CGFloat
    var opacity: Double = 1

    /// How far a coin lying in a stack leans back: its face shows a little over half as tall as it is wide.
    static let lying = acos(0.55)
    static func thickness(for radius: CGFloat) -> CGFloat { radius * 0.28 }
    /// How much higher each coin of a stack sits than the one under it.
    static func step(for radius: CGFloat) -> CGFloat { thickness(for: radius) * CGFloat(sin(lying)) + 0.6 }

    /// The spin of the last coin, shared by the animation and the pill so the hand-over between them has no jump. It
    /// lingers on each face.
    static func spin(_ seconds: TimeInterval) -> Double {
        let turn = seconds / 1.9
        return 2 * .pi * turn - 0.32 * sin(4 * .pi * turn)
    }

    func draw(in context: GraphicsContext) {
        guard opacity > 0.01, radius > 0.5 else { return }
        var context = context
        context.opacity *= opacity

        let cy = cos(yaw), sy = sin(yaw), cp = cos(pitch), sp = sin(pitch), cr = cos(roll), sr = sin(roll)
        func turned(_ x: Double, _ y: Double, _ z: Double) -> (x: Double, y: Double, z: Double) {
            let x1 = x * cy + z * sy, z1 = -x * sy + z * cy
            let y2 = y * cp - z1 * sp, z2 = y * sp + z1 * cp
            return (x1 * cr - y2 * sr, x1 * sr + y2 * cr, z2)
        }
        let across = turned(1, 0, 0), down = turned(0, 1, 0), out = turned(0, 0, 1)
        let facing = out.z >= 0
        let side: Double = facing ? 1 : -1
        // From the face the viewer sees to the one they don't.
        let depth = CGVector(dx: -out.x * side * thickness, dy: -out.y * side * thickness)
        let a = CGVector(dx: across.x * side, dy: across.y * side)
        let b = CGVector(dx: down.x, dy: down.y)
        let face = facing ? front : back ?? front

        let near = CGAffineTransform(
            a: a.dx, b: a.dy, c: b.dx, d: b.dy,
            tx: center.x - depth.dx / 2, ty: center.y - depth.dy / 2
        )
        let disc = CGRect(x: -radius, y: -radius, width: radius * 2, height: radius * 2)
        let nearFace = Path(ellipseIn: disc).applying(near)
        let farFace = nearFace.offsetBy(dx: depth.dx, dy: depth.dy)

        // The edge: both faces and the straight walls between their widest points.
        let length = hypot(depth.dx, depth.dy)
        if length > 0.2 {
            let normal = CGVector(dx: -depth.dy / length, dy: depth.dx / length)
            let angle = atan2(b.dx * normal.dx + b.dy * normal.dy, a.dx * normal.dx + a.dy * normal.dy)
            let reach = CGVector(dx: (cos(angle) * a.dx + sin(angle) * b.dx) * radius, dy: (cos(angle) * a.dy + sin(angle) * b.dy) * radius)
            let o = CGPoint(x: near.tx, y: near.ty)
            var walls = Path()
            walls.move(to: CGPoint(x: o.x + reach.dx, y: o.y + reach.dy))
            walls.addLine(to: CGPoint(x: o.x - reach.dx, y: o.y - reach.dy))
            walls.addLine(to: CGPoint(x: o.x - reach.dx + depth.dx, y: o.y - reach.dy + depth.dy))
            walls.addLine(to: CGPoint(x: o.x + reach.dx + depth.dx, y: o.y + reach.dy + depth.dy))
            walls.closeSubpath()
            let shade = GraphicsContext.Shading.linearGradient(
                Gradient(colors: face.edge),
                startPoint: CGPoint(x: center.x - reach.dx, y: center.y - reach.dy),
                endPoint: CGPoint(x: center.x + reach.dx, y: center.y + reach.dy)
            )
            context.fill(farFace, with: shade)
            context.fill(walls, with: shade)
            context.stroke(farFace, with: .color(.black.opacity(0.5)), lineWidth: max(radius * 0.035, 0.4))
            context.fill(walls, with: shade)
        }

        var flat = context
        flat.concatenate(near)
        strike(face, on: disc, in: flat)
        // A rim that catches the light.
        context.stroke(nearFace, with: .color(Color.white.opacity(face.isCash ? 0.75 : 0.35)), lineWidth: max(radius * 0.025, 0.4))
    }

    private func strike(_ face: CoinFace, on disc: CGRect, in context: GraphicsContext) {
        let round = Path(ellipseIn: disc)
        switch face {
        case .token(let name):
            // The logo art leaves a margin around its disc, so the metal is laid first and the art is struck over it.
            // USDT's is a gem with its letter cut out, so it sits whole on a white coin.
            let isGem = name == "USDT"
            context.fill(round, with: .color(isGem ? Color(hex: 0xF3F6F6) : Color(hex: 0x0B53BF)))
            var inside = context
            inside.clip(to: round)
            inside.rotate(by: .radians(turn))
            inside.draw(context.resolve(Image("Token\(name)")), in: disc.insetBy(dx: radius * (isGem ? -0.06 : -0.34), dy: radius * (isGem ? -0.06 : -0.34)))
            context.fill(round, with: .linearGradient(
                Gradient(stops: [.init(color: Color.white.opacity(0.26), location: 0), .init(color: .clear, location: 0.5), .init(color: .black.opacity(0.22), location: 1)]),
                startPoint: CGPoint(x: disc.minX, y: disc.minY), endPoint: CGPoint(x: disc.maxX, y: disc.maxY)
            ))
        case .cash(let symbol):
            context.fill(round, with: .linearGradient(
                Gradient(colors: [Color(hex: 0xF7F8FA), Color(hex: 0xD5D8DC), Color(hex: 0xB2B5BB)]),
                startPoint: CGPoint(x: disc.minX, y: disc.minY), endPoint: CGPoint(x: disc.maxX, y: disc.maxY)
            ))
            context.stroke(Path(ellipseIn: disc.insetBy(dx: radius * 0.13, dy: radius * 0.13)), with: .color(.black.opacity(0.10)), lineWidth: radius * 0.035)
            // "KSh" and "GH₵" shrink to fit the coin that "₦" fills.
            let size = radius * (symbol.count == 1 ? 1.12 : symbol.count == 2 ? 0.8 : 0.62)
            let text = Text(symbol).font(.system(size: size, weight: .bold, design: .rounded))
            var struck = context
            struck.rotate(by: .radians(turn))
            struck.draw(text.foregroundStyle(Color.white.opacity(0.8)), at: CGPoint(x: radius * 0.02, y: radius * 0.05))
            struck.draw(text.foregroundStyle(Color(hex: 0x4B4E54)), at: .zero)
        }
    }
}

private extension CoinFace {
    var isCash: Bool { if case .cash = self { true } else { false } }
}
