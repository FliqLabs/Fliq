import SwiftUI
import UIKit

/// Money leaving: the person's dollars cross over coin by coin, drop into the bank, and the last coin carries on up to
/// the pill at the top of Home. It covers the app while the send is handed over, so there is no spinner to wait on. A tap
/// goes straight to Home.
struct SendFlightView: View {
    let flight: MoneyInFlight
    let trip: MoneyInFlight.Trip
    @State private var tint = Color(hex: 0x2A2A2E)

    private static let from = CoinFace.token("USDC")

    var body: some View {
        GeometryReader { proxy in
            TimelineView(.animation) { context in
                scene(at: context.date, in: proxy)
            }
        }
        .ignoresSafeArea()
        .contentShape(Rectangle())
        .onTapGesture { flight.skip() }
        .allowsHitTesting(flight.stage == .flying)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Sending \(trip.amount) to \(trip.to)")
        // Modal: VoiceOver stays here, not on the screens underneath.
        .accessibilityAddTraits([.isButton, .isModal])
        .accessibilityIdentifier("flight")
        .onAppear {
            if let image = trip.place?.image, let found = Self.color(of: image) { tint = found }
            DispatchQueue.main.async { flight.opened(trip.id) }
        }
    }

    private func scene(at now: Date, in proxy: GeometryProxy) -> some View {
        let size = CGSize(
            width: proxy.size.width + proxy.safeAreaInsets.leading + proxy.safeAreaInsets.trailing,
            height: proxy.size.height + proxy.safeAreaInsets.top + proxy.safeAreaInsets.bottom
        )
        let dance = CoinDance(size: size, bottom: proxy.safeAreaInsets.bottom)
        let t = now.timeIntervalSince(flight.startedAt)
        let q = flight.leavesAt.map { now.timeIntervalSince($0) / CoinDance.leaving } ?? 0
        let gone = CoinDance.smooth(q / 0.6)
        let cardIn = CoinDance.smooth((t - CoinDance.gathers - 0.2) / 0.36)
        let landed = CoinDance.landed(at: t)

        return ZStack(alignment: .topLeading) {
            Theme.ground.opacity(1 - gone)

            glow(dance, at: t).opacity(1 - gone)

            // Behind the card, so the coins drop in.
            Canvas { context, _ in
                guard flight.leavesAt == nil else { return }
                for coin in dance.coins(at: t, from: Self.from, to: trip.coin) { coin.draw(in: context) }
            }

            if let place = trip.place {
                FlightCard(place: place, tint: tint)
                    .frame(width: dance.card.width, height: dance.card.height)
                    .rotation3DEffect(.degrees(6 * (1 - cardIn)), axis: (1, 0, 0))
                    .scaleEffect(0.94 + 0.06 * cardIn - 0.05 * gone)
                    .opacity(cardIn * (1 - gone))
                    .offset(x: dance.card.minX, y: dance.card.minY + CoinDance.nudge(at: t) + 26 * (1 - cardIn) + 30 * gone)
            }

            FlightCaption(trip: trip, left: CoinDance.count - CoinDance.lifted(at: t), landed: landed)
                .frame(width: size.width)
                .offset(y: CoinDance.mix(size.height * 0.585, dance.card.maxY + 34, CoinDance.smooth((t - CoinDance.gathers) / 0.32)))
                .opacity(CoinDance.smooth((t - 0.3) / 0.3) * (1 - gone))

            if flight.leavesAt != nil {
                Canvas { context, _ in
                    let pill = flight.pillCoin == .zero
                        ? CGRect(x: size.width / 2 - 80, y: proxy.safeAreaInsets.top + 24, width: FlightPill.coin, height: FlightPill.coin)
                        : flight.pillCoin
                    dance.leaving(min(q, 1), spinning: now.timeIntervalSince(flight.spinsFrom), to: pill, from: Self.from, to: trip.coin)
                        .draw(in: context)
                }
            }
        }
        .frame(width: size.width, height: size.height)
        .sensoryFeedback(.impact(weight: .light, intensity: 0.7), trigger: landed) { old, now in now > old }
        .sensoryFeedback(.impact(flexibility: .soft, intensity: 0.5), trigger: CoinDance.dropped(at: t)) { old, now in now > old }
    }

    /// Blue light around the stablecoins that fades as they leave, and a faint ring where the first one will land.
    private func glow(_ dance: CoinDance, at t: Double) -> some View {
        let left = Double(CoinDance.count - CoinDance.lifted(at: t)) / Double(CoinDance.count)
        let shown = CoinDance.smooth((t - 0.35) / 0.5)
        let ring = CoinDance.smooth((t - 0.6) / 0.3) * (1 - CoinDance.smooth((t - CoinDance.hopStart(0) - 0.6) / 0.25))
        let reach = dance.radius * 4.6
        return ZStack(alignment: .topLeading) {
            Ellipse()
                .fill(RadialGradient(colors: [Color(hex: 0x3B7BFF).opacity(0.42), Color(hex: 0x3B7BFF).opacity(0.12), .clear], center: .center, startRadius: 0, endRadius: reach))
                .frame(width: reach * 2, height: reach * 2)
                .offset(x: dance.left.x - reach, y: dance.left.y - reach - dance.radius * 0.6)
                .opacity(shown * left)
                .animation(.easeOut(duration: 0.35), value: left)
            Ellipse()
                .stroke(Theme.wash(0.28), lineWidth: 1)
                .frame(width: dance.radius * 2, height: dance.radius * 1.1)
                .offset(x: dance.right.x - dance.radius, y: dance.right.y - dance.radius * 0.55)
                .opacity(ring)
        }
    }

    /// The colour a logo is known by: GTBank's orange, OPay's green. Grey and white don't count.
    static func color(of image: String) -> Color? {
        guard let cg = UIImage(named: image)?.cgImage else { return nil }
        let side = 24
        var pixels = [UInt8](repeating: 0, count: side * side * 4)
        let drawn = pixels.withUnsafeMutableBytes { buffer -> Bool in
            guard let context = CGContext(
                data: buffer.baseAddress, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side * 4,
                space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
            ) else { return false }
            context.draw(cg, in: CGRect(x: 0, y: 0, width: side, height: side))
            return true
        }
        guard drawn else { return nil }
        var red = 0.0, green = 0.0, blue = 0.0, total = 0.0
        for index in stride(from: 0, to: pixels.count, by: 4) {
            let r = Double(pixels[index]) / 255, g = Double(pixels[index + 1]) / 255, b = Double(pixels[index + 2]) / 255
            let weight = pow(max(r, g, b) - min(r, g, b), 2)
            red += r * weight; green += g * weight; blue += b * weight; total += weight
        }
        guard total > 2 else { return nil }
        return Color(red: red / total, green: green / total, blue: blue / total)
    }
}

/// "Sending to Dara Okonkwo", and the two amounts rolling as each coin leaves and lands.
private struct FlightCaption: View {
    let trip: MoneyInFlight.Trip
    let left: Int
    let landed: Int

    var body: some View {
        VStack(spacing: 8) {
            Text("Sending to \(trip.to)")
                .font(.system(size: 19, weight: .semibold))
                .foregroundStyle(Theme.textPrimary)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
            HStack(spacing: 8) {
                Text("$" + Money.grouped(share(trip.dollars, left), decimals: 2))
                    .contentTransition(.numericText(value: Double(left)))
                Image(systemName: "arrow.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(Theme.textTertiary)
                Text(trip.symbol + Money.grouped(share(trip.arriving, landed), decimals: trip.decimals))
                    .contentTransition(.numericText(value: Double(landed)))
                    .foregroundStyle(Theme.textPrimary)
            }
            .font(.system(size: 15, weight: .medium).monospacedDigit())
            .foregroundStyle(Theme.textSecondary)
            .animation(.snappy(duration: 0.3), value: left)
            .animation(.snappy(duration: 0.3), value: landed)
        }
        .padding(.horizontal, 24)
    }

    private func share(_ whole: Double, _ coins: Int) -> Double {
        coins == CoinDance.count ? whole : whole * Double(coins) / Double(CoinDance.count)
    }
}

/// The account the money is going to, in its bank's own colour.
private struct FlightCard: View {
    let place: MoneyInFlight.Place
    let tint: Color

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 24, style: .continuous)
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 10) {
                if let image = place.image, UIImage(named: image) != nil {
                    Image(image).resizable().scaledToFill().frame(width: 34, height: 34).clipShape(Circle())
                } else {
                    Icon("building.columns.fill", size: 18).frame(width: 34, height: 34).background(Color.white.opacity(0.14), in: Circle())
                }
                Text(place.name).font(.system(size: 17, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.7)
                Spacer(minLength: 0)
                if let flag = place.flag { Text(flag).font(.system(size: 20)) }
            }
            Spacer(minLength: 0)
            Text(place.holder).font(.system(size: 16, weight: .medium)).lineLimit(1).minimumScaleFactor(0.7)
            Text(place.detail)
                .font(.system(size: 14).monospacedDigit())
                .foregroundStyle(Color.white.opacity(0.7))
                .padding(.top, 3)
        }
        .foregroundStyle(.white)
        .padding(20)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background {
            ZStack {
                Color(hex: 0x141416)
                LinearGradient(colors: [tint.opacity(0.85), tint.opacity(0.45)], startPoint: .topLeading, endPoint: .bottomTrailing)
                LinearGradient(
                    stops: [.init(color: Color.white.opacity(0.16), location: 0), .init(color: .clear, location: 0.4), .init(color: .black.opacity(0.28), location: 1)],
                    startPoint: .topLeading, endPoint: .bottomTrailing
                )
            }
            .clipShape(shape)
        }
        .overlay(shape.strokeBorder(Color.white.opacity(0.16), lineWidth: 1))
        .shadow(color: .black.opacity(0.5), radius: 24, y: 14)
    }
}
