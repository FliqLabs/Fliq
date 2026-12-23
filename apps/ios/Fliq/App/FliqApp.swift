import SwiftUI

@main
struct FliqApp: App {
    @UIApplicationDelegateAdaptor(FliqAppDelegate.self) private var appDelegate
    @State private var environment = AppEnvironment.live()
    @Environment(\.scenePhase) private var scenePhase
    @AppStorage(Appearance.storageKey) private var appearance: Appearance = .system

    var body: some Scene {
        WindowGroup {
            Group {
                if environment.profile.isOnboarded {
                    RootView()
                        .task {
                            LiveMoney.shared.start(environment)
                            await PushNotifications.shared.start(environment)
                        }
                        .fullScreenCover(isPresented: .constant(environment.needsDollarWallet)) {
                            DollarAccountGateView()
                                .environment(environment)
                                .preferredColorScheme(appearance.colorScheme)
                        }
                        .fullScreenCover(isPresented: .constant(environment.lock.needsSetup && !environment.needsDollarWallet)) {
                            SecureFliqView(lock: environment.lock)
                                .preferredColorScheme(appearance.colorScheme)
                        }
                } else {
                    OnboardingView(environment: environment)
                }
            }
            .overlay {
                if environment.profile.isOnboarded, environment.lock.isLocked {
                    LockScreen(lock: environment.lock) { Task { await environment.forgotPasscode() } }
                        .transition(.opacity)
                } else if environment.lock.isEnabled, scenePhase != .active {
                    PrivacyCover()
                }
            }
            .animation(.easeInOut(duration: 0.3), value: environment.profile.isOnboarded)
            .animation(.easeInOut(duration: 0.2), value: environment.lock.isLocked)
            .environment(environment)
            .preferredColorScheme(appearance.colorScheme)
            .onAppear { appearance.applyToWindows() }
            .onChange(of: appearance) { _, new in new.applyToWindows() }
            .task { environment.lock.launched() }
            // A payment request link ("Open fliq" on its web page). Home opens it once the user is in.
            .onOpenURL { url in
                if let link = PayLink(url) { environment.pendingPayLink = link }
                if let invite = InviteLink(url) { environment.pendingInvite = invite }
            }
            .onChange(of: scenePhase) { _, phase in
                switch phase {
                case .background: environment.lock.movedToBackground()
                case .active:
                    environment.lock.cameToForeground()
                    Task {
                        await environment.refreshVault()
                        await environment.refreshActivity()
                    }
                default: break
                }
            }
        }
    }
}
