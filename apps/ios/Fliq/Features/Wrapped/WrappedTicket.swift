import SwiftUI

/// The receipt for one slide: the same white ticket a payment gets (see `ReceiptCard`), with one fact of the year on
/// it in place of a payment. The top holds the fact, the stub under the tear says whose receipt it is.
struct WrappedTicket: View {
    let slide: WrappedStory.Slide
    let story: WrappedStory
    /// 0 before the figure has counted up, 1 once it has. Bars grow with it too.
    var count: Double = 1
    /// The summary's stamp: off until it lands.
    var isStamped = true
    /// A picture that leaves the app names the other person by first name only, with no photo and no fliq name.
    var isForSharing = false

    static let ink = Color(hex: 0x0A0A0A)
    static let muted = Color(hex: 0x6B6B6B)
    static let hairline = Color(hex: 0xE6E6E6)
    static let stub = Color(hex: 0xF4F4F5)
    static let stamp = Color(hex: 0x5B4BE0)

    var body: some View {
        VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 0) {
                header.padding(.bottom, 20)
                content
            }
            .padding(.horizontal, 22)
            .padding(.top, 20)
            .padding(.bottom, 14)
            tear
            HStack(alignment: .top) {
                stubItem("Account", story.account, mono: false)
                Spacer()
                stubItem("Reference", story.reference, mono: true, trailing: true)
            }
            .padding(.horizontal, 22)
            .padding(.top, 10)
            .padding(.bottom, 18)
            .background(Self.stub)
        }
        .foregroundStyle(Self.ink)
        .background(Color.white)
        .clipShape(RoundedRectangle(cornerRadius: 26, style: .continuous))
        // The two bites in the tear line are cut right through, so whatever is behind the ticket shows in them.
        .compositingGroup()
        .environment(\.colorScheme, .light)
        .accessibilityElement(children: .combine)
    }

    private var header: some View {
        HStack {
            Wordmark(size: 20)
            Spacer()
            if slide.scene == .summary {
                WrappedStamp(year: story.year)
                    .scaleEffect(isStamped ? 1 : 1.7)
                    .opacity(isStamped ? 1 : 0)
            } else {
                Text(slide.tag)
                    .font(.system(size: 11, weight: .medium))
                    .padding(.horizontal, 10).padding(.vertical, 6)
                    .background(Self.stub, in: Capsule())
            }
        }
        .frame(height: 30)
    }

    @ViewBuilder
    private var content: some View {
        switch slide.body {
        case .figure(let label, let figure, let note, let facts):
            VStack(alignment: .leading, spacing: 0) {
                Text(label).font(.system(size: 13)).foregroundStyle(Self.muted)
                CountedText(progress: count, figure: figure)
                    .font(.system(size: 50, weight: .semibold))
                    .tracking(-1.6)
                    .monospacedDigit()
                    .lineLimit(1)
                    .minimumScaleFactor(0.45)
                    .padding(.top, 2)
                if let note {
                    Text(note).font(.system(size: 14, weight: .medium)).fixedSize(horizontal: false, vertical: true).padding(.top, 8)
                }
                if !facts.isEmpty { factRow(facts).padding(.top, 18) }
            }
            .padding(.bottom, 8)
        case .person(let name, let handle, let photo, let facts, let note):
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 14) {
                    PersonAvatar(name: name, photoURL: isForSharing ? nil : photo, size: 60)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(isForSharing ? WrappedStory.first(name) : name)
                            .font(.system(size: 28, weight: .semibold)).tracking(-0.8).lineLimit(1).minimumScaleFactor(0.6)
                        if !isForSharing { Text(handle).font(.system(size: 15)).foregroundStyle(Self.muted).lineLimit(1) }
                    }
                }
                factRow(facts).padding(.top, 20)
                if let note { Text(note).font(.system(size: 13)).foregroundStyle(Self.muted).padding(.top, 14) }
            }
            .padding(.bottom, 8)
        case .months(let levels, let top, let facts):
            VStack(alignment: .leading, spacing: 0) {
                WrappedMonths(levels: levels, top: top, grown: count)
                    .frame(height: 92)
                factRow(facts).padding(.top, 18)
            }
            .padding(.bottom, 8)
        case .rows(let rows):
            VStack(spacing: 0) {
                ForEach(rows) { row in
                    HStack(alignment: .firstTextBaseline) {
                        Text(row.label).font(.system(size: 14)).foregroundStyle(Self.muted)
                        Spacer(minLength: 12)
                        Text(shown(row)).font(.system(size: 15, weight: .medium)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.7)
                    }
                    .padding(.vertical, 10)
                    .overlay(alignment: .bottom) {
                        if row.id != rows.last?.id { Rectangle().fill(Self.hairline).frame(height: 1) }
                    }
                }
            }
        }
    }

    /// In a shared picture the top person is not named by their fliq name.
    private func shown(_ row: WrappedStory.Fact) -> String {
        guard isForSharing, row.label == "Top person", case .person(let name, _, _, _, _)? = story.slides.first(where: { $0.scene == .person })?.body else { return row.value }
        return WrappedStory.first(name)
    }

    private func factRow(_ facts: [WrappedStory.Fact]) -> some View {
        HStack(alignment: .top, spacing: 12) {
            ForEach(facts) { fact in
                VStack(alignment: .leading, spacing: 4) {
                    Text(fact.label).font(.system(size: 12)).foregroundStyle(Self.muted)
                    Text(fact.value).font(.system(size: 17, weight: .medium)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.7)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }

    private func stubItem(_ label: String, _ value: String, mono: Bool, trailing: Bool = false) -> some View {
        VStack(alignment: trailing ? .trailing : .leading, spacing: 5) {
            Text(label).font(.system(size: 12)).foregroundStyle(Self.muted)
            Text(value)
                .font(mono ? .system(size: 14, weight: .medium, design: .monospaced) : .system(size: 15, weight: .semibold))
                .lineLimit(1)
                .frame(height: 20)
        }
    }

    /// The perforation, as on a payment receipt: a dashed line with a half-circle bitten out of each edge.
    private var tear: some View {
        HStack(spacing: 0) {
            Circle().fill(.black).frame(width: 20, height: 20).offset(x: -10).blendMode(.destinationOut)
            DashLine().stroke(Self.hairline, style: StrokeStyle(lineWidth: 1.5, dash: [6, 6])).frame(height: 1.5)
            Circle().fill(.black).frame(width: 20, height: 20).offset(x: 10).blendMode(.destinationOut)
        }
        .frame(height: 20)
        .background(alignment: .top) { Color.white.frame(height: 10) }
        .background(alignment: .bottom) { Self.stub.frame(height: 10) }
    }

    private struct DashLine: Shape {
        func path(in rect: CGRect) -> Path {
            var path = Path()
            path.move(to: CGPoint(x: rect.minX, y: rect.midY))
            path.addLine(to: CGPoint(x: rect.maxX, y: rect.midY))
            return path
        }
    }
}

/// A figure that counts to its value as `progress` runs from 0 to 1. SwiftUI calls the body on every frame of the
/// animation, so the digits roll instead of jumping.
struct CountedText: View, @preconcurrency Animatable {
    var progress: Double
    let figure: WrappedStory.Figure

    var animatableData: Double {
        get { progress }
        set { progress = newValue }
    }

    var body: some View {
        Text(figure.text(at: progress))
    }
}

/// Twelve bars, one a month, with the busiest one in ink.
struct WrappedMonths: View {
    let levels: [Int]
    let top: Int
    var grown: Double = 1

    private static let initials = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"]

    var body: some View {
        let most = max(1, levels.max() ?? 1)
        HStack(alignment: .bottom, spacing: 0) {
            ForEach(0..<12, id: \.self) { month in
                let level = month < levels.count ? Double(levels[month]) / Double(most) : 0
                let isTop = month == top - 1
                VStack(spacing: 6) {
                    GeometryReader { proxy in
                        Capsule()
                            .fill(isTop ? WrappedTicket.ink : WrappedTicket.hairline)
                            .frame(width: 10, height: max(4, proxy.size.height * level * grown))
                            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
                    }
                    Text(Self.initials[month])
                        .font(.system(size: 10, weight: isTop ? .bold : .regular))
                        .foregroundStyle(isTop ? WrappedTicket.ink : WrappedTicket.muted)
                }
                .frame(maxWidth: .infinity)
            }
        }
        .accessibilityHidden(true)
    }
}

/// The ink stamp on the last receipt: the year is settled.
struct WrappedStamp: View {
    let year: Int

    var body: some View {
        HStack(spacing: 5) {
            Image(systemName: "checkmark").font(.system(size: 9, weight: .heavy))
            Text("\(String(year)) SETTLED").font(.system(size: 10, weight: .heavy)).tracking(0.8)
        }
        .foregroundStyle(WrappedTicket.stamp)
        .padding(.horizontal, 9)
        .padding(.vertical, 6)
        .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).strokeBorder(WrappedTicket.stamp, lineWidth: 1.6))
        .rotationEffect(.degrees(-6))
        .accessibilityLabel("\(String(year)) settled")
    }
}
