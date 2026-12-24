import SwiftUI

/// The Christmas look (24 Dec 2026): snow, a string of lights and a Santa hat laid over the screens that are already
/// there. Nothing moves or changes size for it. It is on through December up to 3 January by the phone's calendar,
/// and anyone can turn it off in Settings.
enum Festive {
    /// True when the user turned the look off. The default is on, so the key says "off".
    static let offKey = "festive.off"

    static func isSeason(_ date: Date = .now) -> Bool {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .current
        let parts = calendar.dateComponents([.month, .day], from: date)
        guard let month = parts.month, let day = parts.day else { return false }
        return month == 12 || (month == 1 && day <= 3)
    }
}

/// `@FestiveLook var festive`: true while the Christmas look should show.
@propertyWrapper
struct FestiveLook: DynamicProperty {
    @AppStorage(Festive.offKey) private var off = false

    var wrappedValue: Bool { !off && Festive.isSeason() }
}

/// A limited invite offer, named on the chip that sits over the invite headline: "Christmas offer · Ends 3 Jan".
struct OfferChip: View {
    let offer: ReferralOffer
    var now: Date = .now

    var body: some View {
        HStack(spacing: 6) {
            if offer.isChristmas {
                Image(systemName: "snowflake")
                    .font(.system(size: 11, weight: .bold))
                    .foregroundStyle(Self.berry)
            }
            Text(offer.title).foregroundStyle(Theme.textPrimary)
            Text("·").foregroundStyle(Theme.textTertiary)
            Text(offer.endsLine(now: now)).foregroundStyle(Theme.textSecondary)
        }
        .font(.system(size: 13, weight: .semibold))
        .monospacedDigit()
        .padding(.horizontal, 12)
        .frame(height: 30)
        .background(Theme.wash(0.08), in: Capsule())
        .overlay(Capsule().strokeBorder(Theme.wash(0.10)))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("invite.offer")
    }

    static let berry = Color(red: 0.90, green: 0.24, blue: 0.26)
}
