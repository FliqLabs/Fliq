import SwiftUI

struct DollarActivityView: View {
    let model: DollarModel

    var body: some View {
        ScrollView {
            DollarActivityList(items: model.activity).padding(.top, 8)
        }
        .refreshable { await model.refresh() }
        .fliqScreen("Activity")
    }
}

struct DollarActivityList: View {
    let items: [ActivityItem]

    var body: some View {
        VStack(spacing: 0) {
            ForEach(items) { item in
                row(DollarWords.line(item), at: item.at)
                if item.id != items.last?.id { Rectangle().fill(Theme.hairline).frame(height: 1) }
            }
        }
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 16))
    }

    private func row(_ line: DollarWords.Line, at date: Date) -> some View {
        HStack(spacing: 12) {
            Icon(line.incoming ? "arrow.down" : "arrow.up", size: 18)
                .frame(width: 36, height: 36)
                .background(Theme.surfaceRaised, in: Circle())
            VStack(alignment: .leading, spacing: 3) {
                Text(line.title).font(.system(size: 15, weight: .medium)).lineLimit(1)
                Text("\(line.status) · \(date.formatted(.relative(presentation: .named)))")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.textMuted)
            }
            Spacer()
            Text(line.amount)
                .font(.system(size: 15, weight: .medium))
                .monospacedDigit()
                .foregroundStyle(line.stopped ? Theme.textMuted : line.incoming ? Theme.confirmed : Theme.textPrimary)
                .strikethrough(line.stopped)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .accessibilityElement(children: .combine)
    }
}
