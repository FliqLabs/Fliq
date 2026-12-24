import SwiftUI

/// Invite friends (23 Dec 2026): the headline reward, how it works, what it has earned, the friends who came, and the
/// link to share. One job per screen: the amount and the link are the whole story.
struct InviteView: View {
    @State var model: InviteModel
    @State private var addingCode = false
    @State private var shown = false
    @FestiveLook private var festive
    /// The Christmas offer is running and the look is on: the hat, the garland and the snow.
    private var isChristmas: Bool { festive && model.overview?.offer?.isChristmas == true }

    var body: some View {
        ScrollView {
            VStack(spacing: 0) {
                if let overview = model.overview {
                    hero(overview).padding(.top, 28)
                    steps(overview).padding(.top, 36).earnRise(shown, order: 2)
                    totals(overview).padding(.top, 20).earnRise(shown, order: 3)
                    if overview.canSetInviter { invitedBy.padding(.top, 20).earnRise(shown, order: 4) }
                    if let inviter = overview.inviter { invitedByRow(inviter).padding(.top, 20).earnRise(shown, order: 4) }
                    friends(overview).padding(.top, 32).earnRise(shown, order: 5)
                } else if model.failed {
                    Text("We couldn't load your invite link just now. Pull down to try again.")
                        .font(.system(size: 15))
                        .foregroundStyle(Theme.textSecondary)
                        .multilineTextAlignment(.center)
                        .padding(.top, 80)
                } else {
                    loading.padding(.top, 48)
                }
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 24)
            .frame(maxWidth: .infinity)
            .background(alignment: .top) {
                if isChristmas { Snowfall(count: 26, tint: Color(dark: 0xFFFFFF, light: 0x9FB2CC)).frame(height: 460) }
            }
        }
        .scrollIndicators(.hidden)
        .safeAreaInset(edge: .bottom) { if model.overview?.link != nil { linkBar.earnRise(shown, order: 1) } }
        .refreshable { await model.load() }
        .fliqScreen("Invite friends")
        .task {
            await model.load()
            withAnimation { shown = true }
        }
        .sheet(isPresented: $addingCode, onDismiss: { Task { await model.load() } }) {
            InviteCodeSheet(model: InviteCodeModel(api: model.api)) { addingCode = false }
                .presentationDetents([.medium])
                .presentationDragIndicator(.visible)
                .presentationCornerRadius(32)
                .presentationBackground(Theme.sheet)
        }
    }

    // MARK: Pieces

    private func hero(_ overview: ReferralOverview) -> some View {
        VStack(spacing: 18) {
            if let offer = overview.offer { OfferChip(offer: offer).earnRise(shown, order: 0).padding(.bottom, isChristmas ? 14 : 2) }
            HStack(spacing: -14) {
                PersonAvatar(name: model.profile.displayName ?? model.profile.name ?? "you", photoURL: model.photoURL, size: 72)
                    .overlay(Circle().strokeBorder(Theme.base, lineWidth: 3))
                    .santaHat(isChristmas, avatar: 72)
                Circle()
                    .strokeBorder(style: StrokeStyle(lineWidth: 1.5, dash: [5, 5]))
                    .foregroundStyle(Theme.textTertiary)
                    .background(Circle().fill(Theme.surfaceRaised))
                    .overlay(Icon("plus", size: 24).foregroundStyle(Theme.textSecondary))
                    .frame(width: 72, height: 72)
            }
            .earnRise(shown, order: 0)
            VStack(spacing: 8) {
                Text("Earn \(PlanOverview.points(overview.inviterPoints)) for every friend")
                    .font(.system(size: 30, weight: .bold))
                    .tracking(-0.8)
                    .foregroundStyle(Theme.textPrimary)
                Text("They get \(PlanOverview.points(overview.friendPoints)) too, once they send or cash out \(ReferralOverview.whole(overview.qualifyUsd)).")
                    .font(.system(size: 15))
                    .foregroundStyle(Theme.textSecondary)
            }
            .multilineTextAlignment(.center)
            .earnRise(shown, order: 1)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("invite.hero")
    }

    private func steps(_ overview: ReferralOverview) -> some View {
        VStack(spacing: 0) {
            step(1, "Share your link", "By chat, text or anywhere else.")
            step(2, "Your friend joins with it", "Their code is filled in when they sign up.")
            step(3, "You both get points", "When they move \(ReferralOverview.whole(overview.qualifyUsd)) in their first \(overview.windowDays) days. Points double on fliq Plus.", isLast: true)
        }
        .padding(.horizontal, 16)
        // Room under the garland, so it never sits on the first step.
        .padding(.top, isChristmas ? 12 : 0)
        .fliqGlass(RoundedRectangle(cornerRadius: 22, style: .continuous))
        .overlay(alignment: .top) {
            if isChristmas { Garland().padding(.horizontal, -5).offset(y: -12) }
        }
    }

    private func step(_ number: Int, _ title: String, _ text: String, isLast: Bool = false) -> some View {
        HStack(alignment: .top, spacing: 14) {
            Text("\(number)")
                .font(.system(size: 13, weight: .bold))
                .foregroundStyle(Theme.onInverse)
                .frame(width: 24, height: 24)
                .background(Theme.inverse, in: Circle())
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(.system(size: 16, weight: .semibold)).foregroundStyle(Theme.textPrimary)
                Text(text).font(.system(size: 14)).foregroundStyle(Theme.textSecondary).fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 14)
        .overlay(alignment: .bottom) { if !isLast { Rectangle().fill(Theme.hairline).frame(height: 0.5).padding(.leading, 38) } }
    }

    private func totals(_ overview: ReferralOverview) -> some View {
        HStack(spacing: 0) {
            figure("This month", "\(overview.thisMonthPoints.formatted()) pts")
            Rectangle().fill(Theme.hairline).frame(width: 0.5, height: 36)
            figure("Your points", overview.totalPoints.formatted())
            Rectangle().fill(Theme.hairline).frame(width: 0.5, height: 36)
            figure("Friends", "\(overview.qualified) of \(overview.invited)")
        }
        .padding(.vertical, 16)
        .fliqGlass(RoundedRectangle(cornerRadius: 22, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("invite.totals")
    }

    private func figure(_ label: String, _ value: String) -> some View {
        VStack(spacing: 4) {
            Text(label).font(.system(size: 12, weight: .medium)).foregroundStyle(Theme.textSecondary)
            Text(value).font(.system(size: 18, weight: .semibold)).monospacedDigit().foregroundStyle(Theme.textPrimary)
        }
        .frame(maxWidth: .infinity)
    }

    private var invitedBy: some View {
        Button { addingCode = true } label: {
            HStack(spacing: 12) {
                Icon("person.fill", size: 20).foregroundStyle(Theme.textPrimary)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Did a friend invite you?").font(.system(size: 16, weight: .semibold)).foregroundStyle(Theme.textPrimary)
                    Text("Add their code in your first week and you both get points.").font(.system(size: 13)).foregroundStyle(Theme.textSecondary)
                }
                Spacer()
                Icon("chevron.right", size: 16).foregroundStyle(Theme.textTertiary)
            }
            .padding(16)
            .fliqGlass(RoundedRectangle(cornerRadius: 22, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.pressable(scale: 0.98))
        .accessibilityIdentifier("invite.addCode")
    }

    private func invitedByRow(_ inviter: ReferralPerson) -> some View {
        HStack(spacing: 12) {
            PersonAvatar(name: inviter.shownName, photoURL: inviter.photoURL, size: 36)
            Text("\(inviter.shownName) invited you").font(.system(size: 15, weight: .medium)).foregroundStyle(Theme.textPrimary)
            Spacer()
        }
        .padding(16)
        .fliqGlass(RoundedRectangle(cornerRadius: 22, style: .continuous))
    }

    @ViewBuilder
    private func friends(_ overview: ReferralOverview) -> some View {
        if overview.friends.isEmpty {
            VStack(spacing: 6) {
                Text("No friends yet").font(.system(size: 16, weight: .semibold)).foregroundStyle(Theme.textPrimary)
                Text("Share your link and they show up here.").font(.system(size: 14)).foregroundStyle(Theme.textSecondary)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 8)
        } else {
            VStack(alignment: .leading, spacing: 4) {
                SectionLabel(text: "Friends")
                ForEach(overview.friends) { friend in
                    HStack(spacing: 14) {
                        PersonAvatar(name: friend.person.shownName, photoURL: friend.person.photoURL, size: 44)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(friend.person.shownName).font(.system(size: 16, weight: .medium)).foregroundStyle(Theme.textPrimary)
                            Text(Self.statusLine(friend, qualify: overview.qualifyUsd)).font(.system(size: 13)).foregroundStyle(Theme.textSecondary)
                        }
                        Spacer()
                        if friend.status == .paid {
                            Text("+\(friend.points) pts")
                                .font(.system(size: 15, weight: .semibold))
                                .monospacedDigit()
                                .foregroundStyle(Theme.confirmed)
                        }
                    }
                    .frame(minHeight: 64)
                }
            }
        }
    }

    static func statusLine(_ friend: ReferralFriend, qualify: String) -> String {
        switch friend.status {
        case .joined: "Joined \(friend.joinedAt.formatted(.relative(presentation: .named))). Points when they move \(ReferralOverview.whole(qualify))."
        case .qualified: "Adding points"
        case .paid: "Points added"
        case .refused: "Not counted"
        case .expired: "Didn't get going in time"
        }
    }

    private var linkBar: some View {
        HStack(spacing: 12) {
            Button(action: model.copyLink) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(model.copied ? "Copied" : "Invite link")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(model.copied ? Theme.confirmed : Theme.textSecondary)
                        .contentTransition(.opacity)
                    HStack(spacing: 6) {
                        Text(model.shownLink ?? "").font(.system(size: 15, weight: .semibold)).foregroundStyle(Theme.textPrimary).lineLimit(1)
                        Icon("doc.on.doc", size: 14).foregroundStyle(Theme.textTertiary)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Copy invite link")
            .accessibilityIdentifier("invite.copy")
            if let url = model.overview?.url {
                ShareLink(item: url, message: Text(model.shareMessage)) {
                    Text("Share")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(Theme.onInverse)
                        .padding(.horizontal, 22)
                        .frame(height: 46)
                        .background(Theme.inverse, in: Capsule())
                }
                .buttonStyle(.pressable(scale: 0.96))
                .accessibilityIdentifier("invite.share")
            }
        }
        .padding(.leading, 20)
        .padding(.trailing, 8)
        .padding(.vertical, 8)
        .fliqGlass(Capsule())
        .padding(.horizontal, 16)
        .padding(.bottom, 8)
        .animation(.snappy(duration: 0.2), value: model.copied)
    }

    private var loading: some View {
        VStack(spacing: 14) {
            EarnPlaceholder(width: 150, height: 72, radius: 36)
            EarnPlaceholder(width: 260, height: 34, radius: 10)
            EarnPlaceholder(width: nil, height: 160, radius: 22).padding(.top, 22)
        }
    }
}

/// A friend's code, typed or pasted, looked up as it is typed, then saved.
struct InviteCodeSheet: View {
    @State var model: InviteCodeModel
    let onDone: () -> Void
    @FocusState private var focused: Bool

    var body: some View {
        VStack(spacing: 0) {
            Text("Who invited you?")
                .font(.system(size: 22, weight: .bold))
                .padding(.top, 28)
            Text("Their fliq name, or the link they sent you.")
                .font(.system(size: 14))
                .foregroundStyle(Theme.textSecondary)
                .padding(.top, 6)
            InviteCodeField(model: model, focused: $focused).padding(.top, 24)
            InviteCodeStatus(model: model).padding(.top, 14)
            Spacer()
            Button {
                Task { if await model.save() { onDone() } }
            } label: {
                Text(model.isSaving ? "Saving" : "Save")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Theme.onInverse)
                    .frame(maxWidth: .infinity, minHeight: 54)
                    .modifier(PrimaryFillIf(on: true, shape: Capsule()))
            }
            .buttonStyle(.pressable(scale: 0.97))
            .disabled(!model.canSave)
            .opacity(model.canSave ? 1 : 0.5)
            .accessibilityIdentifier("invite.save")
            .padding(.bottom, 16)
        }
        .padding(.horizontal, 20)
        .onAppear { focused = true }
    }
}

struct InviteCodeField: View {
    @Bindable var model: InviteCodeModel
    var focused: FocusState<Bool>.Binding

    var body: some View {
        HStack(spacing: 8) {
            Text("@").foregroundStyle(Theme.textPrimary.opacity(0.7)).accessibilityHidden(true)
            TextField("friend", text: $model.text)
                .focused(focused)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .keyboardType(.asciiCapable)
                .submitLabel(.done)
                .accessibilityLabel("Friend's code")
                .accessibilityIdentifier("invite.code")
            if !model.text.isEmpty {
                Button { model.text = "" } label: { Icon("xmark.circle.fill", size: 18).foregroundStyle(Theme.textTertiary) }
                    .accessibilityLabel("Clear")
            }
        }
        .font(.system(size: 22, weight: .bold))
        .padding(.horizontal, 22)
        .frame(maxWidth: .infinity, minHeight: 60)
        .background(Theme.field, in: Capsule())
    }
}

struct InviteCodeStatus: View {
    let model: InviteCodeModel

    var body: some View {
        Group {
            if let problem = model.problem {
                ChipLabel(text: problem, symbol: "exclamationmark.circle", color: Theme.warning)
            } else {
                switch model.status {
                case .empty, .invalid: EmptyView()
                case .checking: ChipLabel(text: "Looking…", symbol: "hourglass", color: Theme.textMuted)
                case .found(let person), .saved(let person):
                    HStack(spacing: 8) {
                        PersonAvatar(name: person.shownName, photoURL: person.photoURL, size: 24)
                        Text("\(person.shownName) invited you").font(.system(size: 13, weight: .bold)).foregroundStyle(Theme.confirmed)
                    }
                    .padding(.horizontal, 12)
                    .frame(height: 40)
                    .background(Theme.confirmed.opacity(0.14), in: Capsule())
                case .unknown: ChipLabel(text: "No one on fliq has that name", symbol: "xmark.circle.fill", color: Theme.danger)
                case .unreachable: ChipLabel(text: "Can't check right now", symbol: "wifi.exclamationmark", color: Theme.warning)
                }
            }
        }
        .lineLimit(2)
        .multilineTextAlignment(.center)
        .animation(.easeInOut(duration: 0.2), value: model.status)
        .accessibilityIdentifier("invite.status")
    }
}
