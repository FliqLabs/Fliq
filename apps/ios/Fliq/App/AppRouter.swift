import Observation
import SwiftUI

enum AppRoute: Hashable {
    case send
    case payNew
    case payPerson
    case payAmount
    case payQuote
    case payPaid
    case payRefunded
    case agents
    case settings
    case settingsAccounts
    case settingsAddAccount
    case settingsSecurity
    case settingsNotifications
    case settingsBackup
    case settingsDailyLimit
    case invite
    case agentConnect
    case withdraw
    case withdrawTo
    case withdrawReview
    case bankDeposit
    case nairaTopUp
    case walletSend
    case receipt(payoutId: String)
}

@MainActor
@Observable
final class AppRouter {
    var path: [AppRoute] = []

    func push(_ route: AppRoute) {
        path.append(route)
    }

    /// Replaces the whole stack, for steps that must not be backed out of (a sent payout).
    func replace(with route: AppRoute) {
        path = [route]
    }

    func reset() {
        path.removeAll()
    }

    /// Back to Home with no slide, for when something covers the screen while it changes.
    func resetUnseen() {
        var unseen = Transaction()
        unseen.disablesAnimations = true
        withTransaction(unseen) { path.removeAll() }
    }
}
