import SwiftUI

/// The receipt people actually send each other: a tall card for chats and stories. A headline that says what
/// happened, a white ticket with the five facts, a tear line, then the status. The PDF stays the formal proof.
struct ReceiptCard: View {
    let document: ReceiptDocument

    static let width: CGFloat = 360
    static let height: CGFloat = 640

    private let ground = Color(hex: 0x0B0B0C)
    private let ink = Color(hex: 0x0A0A0A)
    private let muted = Color(hex: 0x6B6B6B)
    private let hairline = Color(hex: 0xE6E6E6)
    private let stub = Color(hex: 0xF4F4F5)
    private let good = Color(hex: 0x23944A)
    private let warn = Color(hex: 0xB87D06)
    private let bad = Color(hex: 0xD9363B)

    var body: some View {
        ZStack(alignment: .top) {
            ground
            glow
            VStack(alignment: .leading, spacing: 0) {
                headline
                Spacer(minLength: 0)
                ticket
                footer.padding(.top, 22)
            }
            .padding(.horizontal, 26)
            .padding(.top, 48)
            .padding(.bottom, 30)
        }
        .frame(width: Self.width, height: Self.height)
        .clipShape(RoundedRectangle(cornerRadius: 36, style: .continuous))
        .environment(\.colorScheme, .dark)
    }

    /// fliq's brand colours, blurred into the top of the card. Still, because it is a picture.
    private var glow: some View {
        ZStack {
            Ellipse().fill(Color(hex: 0x1E2CFF).opacity(0.55)).frame(width: 300, height: 220).offset(x: -90, y: -40)
            Ellipse().fill(Color(hex: 0x7158FF).opacity(0.5)).frame(width: 320, height: 240).offset(x: 80, y: -60)
            Ellipse().fill(Color(hex: 0xC9AAFF).opacity(0.28)).frame(width: 240, height: 180).offset(x: 20, y: 60)
        }
        .frame(width: Self.width + 240, height: 600)
        .blur(radius: 60)
        .mask(LinearGradient(colors: [.black, .black, .black.opacity(0.6), .clear], startPoint: .top, endPoint: .bottom))
        .offset(y: -140)
        .frame(width: Self.width, height: Self.height, alignment: .top)
    }

    private var headline: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("fliq receipt")
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(.white.opacity(0.6))
            if let bank = document.headlineBank {
                Text("Cashed out").modifier(HeadlineText())
                HStack(spacing: 10) {
                    Text("to \(bank)").modifier(HeadlineText())
                    InstitutionLogo(logoKey: document.bankLogoKey, name: bank, size: 38)
                }
            } else {
                Text(document.headline).modifier(HeadlineText())
            }
        }
    }

    private struct HeadlineText: ViewModifier {
        func body(content: Content) -> some View {
            content
                .font(.system(size: 40, weight: .bold, design: .rounded))
                .tracking(-1)
                .foregroundStyle(.white)
                .lineLimit(2)
                .minimumScaleFactor(0.6)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var ticket: some View {
        VStack(spacing: 0) {
            VStack(spacing: 0) {
                HStack {
                    Wordmark(size: 22)
                    Spacer()
                    Text(document.kindTitle)
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(ink)
                        .padding(.horizontal, 12).padding(.vertical, 7)
                        .background(stub, in: Capsule())
                }
                .padding(.bottom, 22)
                row("Amount") {
                    Text(document.amount)
                        .font(.system(size: 30, weight: .semibold)).tracking(-0.8).monospacedDigit()
                        .lineLimit(1).minimumScaleFactor(0.6)
                }
                ForEach(Array(document.cardRows.enumerated()), id: \.offset) { _, item in
                    row(item.label) {
                        Text(item.value)
                            .font(item.mono ? .system(size: 14, design: .monospaced) : .system(size: 16, weight: .medium))
                            .lineLimit(1).truncationMode(.middle)
                    }
                }
            }
            .padding(.horizontal, 22)
            .padding(.top, 22)
            .padding(.bottom, 6)
            tear
            HStack(alignment: .bottom) {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Status").font(.system(size: 13)).foregroundStyle(muted)
                    HStack(spacing: 6) {
                        Image(systemName: toneSymbol).font(.system(size: 15, weight: .bold)).foregroundStyle(toneColor)
                        Text(document.status).font(.system(size: 16, weight: .semibold))
                    }
                }
                Spacer()
                VStack(alignment: .trailing, spacing: 8) {
                    Text("Reference").font(.system(size: 13)).foregroundStyle(muted)
                    Text(document.shortReference).font(.system(size: 14, weight: .medium, design: .monospaced))
                }
            }
            .padding(.horizontal, 22)
            .padding(.vertical, 20)
            .background(stub)
        }
        .foregroundStyle(ink)
        .background(Color.white)
        .clipShape(RoundedRectangle(cornerRadius: 28, style: .continuous))
        .environment(\.colorScheme, .light)
    }

    /// The perforation: a dashed line with a half-circle bitten out of each edge, the way a paper stub tears.
    private var tear: some View {
        HStack(spacing: 0) {
            Circle().fill(ground).frame(width: 22, height: 22).offset(x: -11)
            Line().stroke(hairline, style: StrokeStyle(lineWidth: 1.5, dash: [6, 6])).frame(height: 1.5)
            Circle().fill(ground).frame(width: 22, height: 22).offset(x: 11)
        }
        .frame(height: 22)
        .background(alignment: .top) { Color.white.frame(height: 11) }
        .background(alignment: .bottom) { stub.frame(height: 11) }
    }

    private func row<Value: View>(_ label: String, @ViewBuilder value: () -> Value) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(label).font(.system(size: 15)).foregroundStyle(muted)
            Spacer(minLength: 16)
            value().multilineTextAlignment(.trailing)
        }
        .padding(.vertical, 14)
        .overlay(alignment: .bottom) { Rectangle().fill(hairline).frame(height: 1) }
    }

    private var footer: some View {
        HStack {
            Wordmark(size: 18)
            Spacer()
            Text("fliq.cash · \(ReceiptCard.year(document.date))")
                .font(.system(size: 12))
                .foregroundStyle(.white.opacity(0.55))
        }
    }

    private var toneColor: Color {
        switch document.tone {
        case .good: good
        case .moving: warn
        case .bad: bad
        }
    }

    private var toneSymbol: String {
        switch document.tone {
        case .good: "checkmark.circle.fill"
        case .moving: "clock.fill"
        case .bad: "xmark.circle.fill"
        }
    }

    static func year(_ date: Date) -> String {
        String(Calendar.current.component(.year, from: date))
    }

    static func when(_ date: Date) -> String {
        date.formatted(.dateTime.month(.abbreviated).day().year().hour().minute())
    }

    private struct Line: Shape {
        func path(in rect: CGRect) -> Path {
            var path = Path()
            path.move(to: CGPoint(x: rect.minX, y: rect.midY))
            path.addLine(to: CGPoint(x: rect.maxX, y: rect.midY))
            return path
        }
    }
}

extension ReceiptDocument {
    /// "Sent to Dapper", "Received from Frank", "Cashed out to GTBank": what the picture is about, in one line.
    var headline: String {
        let who = party.first?.value ?? ""
        switch kind {
        case "CASH OUT": return "Cashed out to \(party.first { $0.label == "Bank" }?.value ?? who)"
        case "DEPOSIT": return "Added \(amount)"
        case "SEND": return "Sent to a \(party.first { $0.label == "Network" }?.value.split(separator: " on ").last.map(String.init) ?? "") wallet"
        case "REFUSED": return "Refused: \(who)"
        default: return partyHeading == "FROM" ? "Received from \(who)" : "Sent to \(who)"
        }
    }

    /// The bank a cash-out went to, so the headline can show its logo after the name.
    var headlineBank: String? {
        guard kind == "CASH OUT" else { return nil }
        return party.first { $0.label == "Bank" }?.value ?? party.first?.value
    }

    var kindTitle: String {
        switch kind {
        case "TRANSFER": "Transfer"
        case "CASH OUT": "Cash out"
        case "SEND": "Transfer"
        default: kind.capitalized
        }
    }

    /// The facts under the amount: when, who paid, who got it, and what it cost, or the rate for a cash-out.
    var cardRows: [Item] {
        let who = party.first.map { $0.label == "Wallet" ? $0.value : $0.value.localizedCapitalized } ?? ""
        let incoming = partyHeading == "FROM"
        let account = party.first { $0.label == "fliq account" || $0.label == "Account" || $0.label == "Wallet" }?.value
        let counterparty = account.map { who == $0 ? who : "\(who) · \($0)" } ?? who
        let rate = details.first { $0.label == "Rate after fees" }
        let fee = details.first { $0.label == "Fee" || $0.label == "Network fee" }?.value ?? "Free"
        return [
            Item(label: "Date", value: ReceiptCard.when(date)),
            Item(label: "From", value: incoming ? counterparty : "fliq account"),
            Item(label: "To", value: incoming ? "fliq account" : counterparty),
            rate.map { Item(label: "Rate", value: $0.value) } ?? Item(label: "Fee", value: fee),
        ]
    }

    /// "tr_01jb…c4e6": enough to find it, short enough to read in a picture.
    var shortReference: String {
        guard reference.count > 16 else { return reference }
        return "\(reference.prefix(6))…\(reference.suffix(4))"
    }
}

#Preview {
    ReceiptCard(document: ReceiptDocument(
        kind: "TRANSFER", status: "Completed", tone: .good, amountLabel: "Amount sent", amount: "$1,000.00",
        caption: "Sent to Dapper", date: .now, partyHeading: "TO",
        party: [.init(label: "Recipient", value: "Dapper"), .init(label: "fliq account", value: "dapper.fliqaccount.near", mono: true)],
        details: [.init(label: "Transaction type", value: "Transfer"), .init(label: "fliq reference", value: "tr_01jbd9a2c4e6", mono: true)],
        reference: "tr_01jbd9a2c4e6"
    ))
    .padding()
    .background(Color.gray)
}
