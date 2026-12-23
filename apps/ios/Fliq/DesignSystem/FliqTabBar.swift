import SwiftUI

/// The tab bar (23 Dec 2026): a small glass capsule of icons, with no words, so it takes a third of the room the
/// system bar did and the content underneath shows through.
struct FliqTabBar<Tab: Hashable>: View {
    struct Item: Identifiable {
        let tab: Tab
        let icon: String
        let label: String
        var id: Tab { tab }
    }

    @Binding var selection: Tab
    let items: [Item]

    var body: some View {
        HStack(spacing: 2) {
            ForEach(items) { item in
                let isSelected = selection == item.tab
                Button { selection = item.tab } label: {
                    Icon(item.icon, size: 22)
                        .foregroundStyle(isSelected ? Theme.textPrimary : Theme.textTertiary)
                        .frame(width: 54, height: 46)
                        .background {
                            if isSelected {
                                Capsule().fill(Theme.wash(0.14)).padding(.vertical, 3)
                            }
                        }
                        .contentShape(Rectangle())
                }
                .buttonStyle(.pressable(scale: 0.92))
                .accessibilityLabel(item.label)
                .accessibilityAddTraits(isSelected ? .isSelected : [])
                .accessibilityIdentifier("tab.\(item.label.lowercased())")
            }
        }
        .padding(.horizontal, 5)
        .frame(height: 56)
        .fliqGlass(Capsule(), interactive: true)
        .animation(.snappy(duration: 0.22), value: selection)
    }
}
