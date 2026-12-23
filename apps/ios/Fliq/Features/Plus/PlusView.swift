import SwiftUI

/// fliq Plus (23 Dec 2026): one payment for a month of covered sends and double points, approved with Face ID like
/// any send. Built from fliq's own pieces: the aurora, a glass tile with the mark, glass rows, the inverse capsule.
/// Nothing renews by itself.
struct PlusView: View {
    @Environment(AppEnvironment.self) private var environment
    @Environment(\.dismiss) private var dismiss
    @State private var draft: DollarSendDraft?
    @State private var model: DollarModel?
    @State private var working = false
    @State private var problem: String?
    @State private var shown = false

    var body: some View {
        Group {
            if let draft, let model {
                DollarConfirmView(model: model, draft: draft, arrives: DollarConfirmView.rightAway) {
                    self.draft = nil
                    Task { await environment.refreshPlan() }
                    dismiss()
                }
                .padding(.top, 12)
            } else {
                pitch
            }
        }
        .onAppear {
            // The sheet opens from Settings and Home, which may not carry the dollar screens' model.
            if model == nil { model = environment.dollar ?? environment.dollarAPI.map { DollarModel(api: $0, fliq: environment.api) } }
            withAnimation(.snappy(duration: 0.5)) { shown = true }
        }
    }

    private var pitch: some View {
        ScrollView {
            VStack(spacing: 0) {
                HStack {
                    Spacer()
                    Button { dismiss() } label: {
                        Icon("xmark", size: 15)
                            .foregroundStyle(Theme.textSecondary)
                            .frame(width: 36, height: 36)
                            .fliqGlass(Circle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Close")
                }
                .padding(.top, 14)

                tile.padding(.top, 18).earnRise(shown, order: 0)

                Text("fliq Plus")
                    .font(.system(size: 32, weight: .bold))
                    .tracking(-0.8)
                    .foregroundStyle(Theme.textPrimary)
                    .padding(.top, 22)
                    .accessibilityIdentifier("plus.headline")
                    .earnRise(shown, order: 1)
                Text(environment.plan?.isPlus == true ? "Your month of sends on us is on." : "A month of sends on us, and double points.")
                    .font(.system(size: 16))
                    .foregroundStyle(Theme.textSecondary)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 24)
                    .padding(.top, 8)
                    .earnRise(shown, order: 1)

                if let plan = environment.plan {
                    perks(plan).padding(.top, 28).earnRise(shown, order: 2)
                    standing(plan).padding(.top, 12).earnRise(shown, order: 3)
                }
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 16)
        }
        .scrollIndicators(.hidden)
        .scrollBounceBehavior(.basedOnSize)
        .background { Theme.sheet.ignoresSafeArea() }
        .background { Aurora(strength: 0.55) }
        .safeAreaInset(edge: .bottom) { footer }
    }

    /// The fliq mark in a glass tile, the plus sitting on its corner.
    private var tile: some View {
        ZStack(alignment: .bottomTrailing) {
            Image("FliqMark")
                .resizable()
                .scaledToFill()
                .frame(width: 92, height: 92)
                .clipShape(RoundedRectangle(cornerRadius: 26, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 26, style: .continuous).strokeBorder(Theme.wash(0.14)))
            Icon("plus", size: 15)
                .foregroundStyle(Theme.onInverse)
                .frame(width: 30, height: 30)
                .background(Theme.inverse, in: Circle())
                .overlay(Circle().strokeBorder(Theme.sheet, lineWidth: 3))
                .offset(x: 8, y: 8)
        }
        .shadow(color: Color(hex: 0x7158FF).opacity(0.35), radius: 28, y: 10)
        .accessibilityHidden(true)
    }

    private func perks(_ plan: PlanOverview) -> some View {
        VStack(spacing: 0) {
            perk("bolt", "\(plan.plus.coveredSends) covered sends", "No network fee for \(plan.plus.days) days. You have \(plan.free.coveredSends) a month now.")
            perk("sparkles", "\(plan.plus.pointsMultiplier)× points", "Every friend who joins earns you double.")
            perk("arrow.counterclockwise", "Renews only when you say", "One payment. It ends on its own.", isLast: true)
        }
        .padding(.horizontal, 16)
        .fliqGlass(RoundedRectangle(cornerRadius: 24, style: .continuous))
        .accessibilityIdentifier("plus.perks")
    }

    private func perk(_ icon: String, _ title: String, _ text: String, isLast: Bool = false) -> some View {
        HStack(alignment: .top, spacing: 14) {
            Icon(icon, size: 20)
                .foregroundStyle(Theme.textPrimary)
                .frame(width: 36, height: 36)
                .background(Theme.wash(0.08), in: Circle())
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(.system(size: 16, weight: .semibold)).foregroundStyle(Theme.textPrimary)
                Text(text).font(.system(size: 14)).foregroundStyle(Theme.textSecondary).fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 14)
        .overlay(alignment: .bottom) { if !isLast { Rectangle().fill(Theme.hairline).frame(height: 0.5).padding(.leading, 50) } }
        .accessibilityElement(children: .combine)
    }

    /// Where the person is now, in the same chip the rest of the app uses for status.
    private func standing(_ plan: PlanOverview) -> some View {
        HStack(spacing: 10) {
            ChipLabel(text: plan.isPlus ? "Plus" : "Free plan", color: plan.isPlus ? Theme.confirmed : Theme.textSecondary)
            Text(plan.pending ? "Starting as soon as your payment lands" : plan.sendsLine)
                .font(.system(size: 14, weight: .medium))
                .monospacedDigit()
                .foregroundStyle(Theme.textSecondary)
            Spacer()
            if plan.isPlus, let endsAt = plan.endsAt {
                Text("Until \(endsAt.formatted(.dateTime.day().month()))")
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(Theme.textTertiary)
            }
        }
        .padding(.horizontal, 6)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("plus.standing")
    }

    private var buyLabel: String {
        guard let plan = environment.plan else { return "fliq Plus" }
        return plan.isPlus ? "Add another \(plan.plus.days) days · \(plan.price)" : "Get fliq Plus · \(plan.price)"
    }

    private var footer: some View {
        VStack(spacing: 10) {
            if let problem {
                Text(problem).font(.system(size: 14)).foregroundStyle(Theme.warning).multilineTextAlignment(.center)
            }
            Button { Task { await buy() } } label: {
                if working { ProgressView().tint(Theme.onInverse) } else { Text(buyLabel) }
            }
            .buttonStyle(PrimaryButtonStyle(filled: true))
            .disabled(working || environment.plan == nil || model == nil)
            .accessibilityIdentifier("plus.buy")
            if let plan = environment.plan {
                Text("One \(plan.price) payment from your balance · no subscription")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.textTertiary)
            }
        }
        .padding(.horizontal, 20)
        .padding(.top, 12)
        .padding(.bottom, 8)
        .background(Theme.sheet)
    }

    private func buy() async {
        guard let model else { return }
        working = true
        defer { working = false }
        do {
            draft = try await model.api.buyPlus().draft
            problem = nil
        } catch APIError.server(_, let detail) {
            problem = detail.message
        } catch {
            problem = "We couldn't start that just now. Try again in a moment."
        }
    }
}
