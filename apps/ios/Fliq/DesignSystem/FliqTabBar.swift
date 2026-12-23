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
    /// While a list scrolls the whole bar shrinks a little, then grows back when the scroll settles.
    var compact = false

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
        .scaleEffect(compact ? 0.86 : 1)
        .animation(.snappy(duration: 0.22), value: selection)
        .animation(.spring(response: 0.38, dampingFraction: 0.8), value: compact)
    }
}

extension View {
    /// Reports scrolling to the app, so the tab bar shrinks while the finger moves the list and grows back when it
    /// settles. Before iOS 18 the bar simply stays full size.
    @ViewBuilder
    func minimizesTabBar(_ environment: AppEnvironment) -> some View {
        if #available(iOS 18.0, *) {
            onScrollPhaseChange { _, phase in
                environment.isScrolling = phase == .interacting || phase == .decelerating
            }
        } else {
            self
        }
    }
}

extension View {
    /// Keeps a tab root's own bottom content above the bar. Applied inside each navigation stack: an inset on the
    /// stack's parent does not reach the screen's own bottom bar.
    func tabBarRoom(_ shown: Bool) -> some View {
        safeAreaInset(edge: .bottom, spacing: 0) { Color.clear.frame(height: shown ? 64 : 0) }
    }
}
