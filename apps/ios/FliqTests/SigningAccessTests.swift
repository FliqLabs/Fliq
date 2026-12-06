import LocalAuthentication
import XCTest
@testable import Fliq

/// One rule for the user: Face ID with your passkey, and it sends. These pin down how Send gets there.
@MainActor
final class SigningAccessTests: XCTestCase {
    private var defaults: UserDefaults!

    override func setUp() async throws {
        defaults = UserDefaults(suiteName: "SigningAccessTests")
        defaults.removePersistentDomain(forName: "SigningAccessTests")
        SessionPasskey.forget()
    }

    override func tearDown() async throws {
        defaults.removePersistentDomain(forName: "SigningAccessTests")
        SessionPasskey.forget()
    }

    private func access(_ recovery: ScriptedRecovery, passkey: CountingPasskey) -> SigningAccess {
        let access = SigningAccess(recovery: recovery, passkey: passkey.source, links: PasskeyLinks(defaults: defaults))
        access.settleDelay = .zero
        return access
    }

    // MARK: This iPhone is not on the account

    func testThePasskeyAddsThisIPhoneAndTheSendGoesOnInTheSameTap() async throws {
        let recovery = ScriptedRecovery(device: false, passkeyOn: true)
        let passkey = CountingPasskey()
        let signing = access(recovery, passkey: passkey)
        await signing.check()
        XCTAssertTrue(signing.needsThisIPhone)

        var steps = 0
        try await signing.signing { steps += 1 }

        XCTAssertEqual(steps, 1)
        XCTAssertEqual(passkey.asked, 1)
        let calls = await recovery.calls
        XCTAssertEqual(calls, ["restore(with:)"])
        XCTAssertFalse(signing.needsThisIPhone)
    }

    func testAStepThatFindsTheKeyMissingAddsThisIPhoneAndRunsOnceMore() async throws {
        let recovery = ScriptedRecovery(device: false, passkeyOn: true)
        let passkey = CountingPasskey()
        let signing = access(recovery, passkey: passkey)

        var steps = 0
        try await signing.signing {
            steps += 1
            if steps == 1 { throw NEARRPCError(message: "gone", cause: NEARRPCError.unknownAccessKey) }
        }

        XCTAssertEqual(steps, 2)
        XCTAssertEqual(passkey.asked, 1)
    }

    func testWithoutThePasskeysKeyOnTheAccountTheBackupAddsThisIPhone() async throws {
        let recovery = ScriptedRecovery(device: false, passkeyOn: false, backup: true)
        let signing = access(recovery, passkey: CountingPasskey())
        await signing.check()

        var steps = 0
        try await signing.signing { steps += 1 }

        XCTAssertEqual(steps, 1)
        let calls = await recovery.calls
        XCTAssertEqual(calls, ["restore(with:)", "restore()"])
    }

    func testWithNeitherOneClearMessageAndTheStepNeverRuns() async {
        let recovery = ScriptedRecovery(device: false, passkeyOn: false, backup: false)
        let signing = access(recovery, passkey: CountingPasskey())
        await signing.check()

        var steps = 0
        do {
            try await signing.signing { steps += 1 }
            XCTFail("Nothing can add this iPhone")
        } catch {
            XCTAssertEqual(SignFailure(error), .notAdded)
            XCTAssertEqual(SignFailure(error)?.message, SignFailure.notAddedMessage)
        }
        XCTAssertEqual(steps, 0)
    }

    func testACancelledPasskeySheetSaysNothingAndTriesNoBackup() async {
        let recovery = ScriptedRecovery(device: false, passkeyOn: true, backup: true)
        let signing = access(recovery, passkey: CountingPasskey(error: PasskeyError.cancelled))
        await signing.check()

        do {
            try await signing.signing {}
            XCTFail("Cancelled")
        } catch {
            XCTAssertTrue(SignFailure.isCancel(error))
            XCTAssertNil(SignFailure(error))
        }
        let calls = await recovery.calls
        XCTAssertTrue(calls.isEmpty)
    }

    func testOtherFailuresNeverAskForThePasskey() async {
        let recovery = ScriptedRecovery(device: true, passkeyOn: true)
        let passkey = CountingPasskey()
        let signing = access(recovery, passkey: passkey)
        await signing.check()

        do {
            try await signing.signing { throw TransferError.stillPending }
            XCTFail("Still pending")
        } catch {
            XCTAssertEqual(error as? TransferError, .stillPending)
        }
        XCTAssertEqual(passkey.asked, 0)
    }

    // MARK: Putting the passkey's key on the account

    func testAfterASendThePasskeysKeyIsAddedOnceAndNeverAskedAgain() async {
        let recovery = ScriptedRecovery(device: true, passkeyOn: false)
        let passkey = CountingPasskey()
        let signing = access(recovery, passkey: passkey)

        await signing.linkPasskey()
        await signing.linkPasskey()

        XCTAssertEqual(passkey.asked, 1)
        let calls = await recovery.calls
        XCTAssertEqual(calls, ["linkPasskey"])
        let on = await recovery.passkeyOn
        XCTAssertTrue(on)
    }

    func testACancelledLinkWaitsADayAndNeverThrows() async {
        let recovery = ScriptedRecovery(device: true, passkeyOn: false)
        let passkey = CountingPasskey(error: PasskeyError.cancelled)
        let signing = access(recovery, passkey: passkey)

        await signing.linkPasskey()
        await signing.linkPasskey()

        XCTAssertEqual(passkey.asked, 1)
        let links = PasskeyLinks(defaults: defaults)
        XCTAssertFalse(links.isDue("frank.fliq.near"))
        XCTAssertTrue(links.isDue("frank.fliq.near", now: Date.now.addingTimeInterval(PasskeyLinks.retryAfter + 1)))
    }

    func testAnIPhoneThatCannotSignNeverLinks() async {
        let recovery = ScriptedRecovery(device: false, passkeyOn: false)
        let passkey = CountingPasskey()
        let signing = access(recovery, passkey: passkey)
        await signing.check()

        await signing.linkPasskey()

        XCTAssertEqual(passkey.asked, 0)
    }

    func testAddingThisIPhoneWithThePasskeyCountsAsLinked() async throws {
        let recovery = ScriptedRecovery(device: false, passkeyOn: true)
        let passkey = CountingPasskey()
        let signing = access(recovery, passkey: passkey)
        await signing.check()
        try await signing.signing {}

        await signing.linkPasskey()

        XCTAssertEqual(passkey.asked, 1)
        let calls = await recovery.calls
        XCTAssertEqual(calls, ["restore(with:)"])
    }

    func testTheBackupPathKeepsThePasskeysKeyForTheLinkSoItIsAskedOnce() async throws {
        let recovery = ScriptedRecovery(device: false, passkeyOn: false, backup: true)
        let passkey = CountingPasskey()
        let signing = access(recovery, passkey: passkey)
        await signing.check()
        try await signing.signing {}

        await signing.linkPasskey()

        XCTAssertEqual(passkey.asked, 1)
        let calls = await recovery.calls
        XCTAssertEqual(calls, ["restore(with:)", "restore()", "linkPasskey"])
    }

    // MARK: Right after sign-in

    func testAPasskeySignInAddsANewIPhoneWithNoPrompt() async {
        let recovery = ScriptedRecovery(device: false, passkeyOn: true)
        let signing = access(recovery, passkey: CountingPasskey())

        await signing.addThisIPhoneAfterSignIn()

        let calls = await recovery.calls
        XCTAssertEqual(calls, ["restore(with:)"])
        XCTAssertFalse(signing.needsThisIPhone)
    }

    func testWithoutASignInKeyNothingHappensAtLaunch() async {
        let recovery = ScriptedRecovery(device: false, passkeyOn: true)
        let signing = SigningAccess(recovery: recovery, passkey: .signedIn, links: PasskeyLinks(defaults: defaults))

        await signing.addThisIPhoneAfterSignIn()

        let calls = await recovery.calls
        XCTAssertTrue(calls.isEmpty)
    }

    func testTheSignInKeyIsOnlyForItsAccountAndOnlyForAFewMinutes() {
        let key = FixedPasskey()
        SessionPasskey.keep(key, for: "frank.fliq.near")

        XCTAssertNotNil(SessionPasskey.key(for: "frank.fliq.near"))
        XCTAssertNil(SessionPasskey.key(for: "ada.fliq.near"))
        XCTAssertNil(SessionPasskey.key(for: "frank.fliq.near", now: Date.now.addingTimeInterval(SessionPasskey.lifetime + 1)))
    }

    // MARK: One Face ID

    func testAFollowUpReusesTheLastFaceIDOnceAndOnlyWithinAMinute() {
        let approval = LastApproval()
        let context = LAContext()
        approval.keep(context)
        XCTAssertTrue(approval.take() === context)
        XCTAssertNil(approval.take(), "Taken once")

        approval.keep(context, now: Date.now.addingTimeInterval(-LastApproval.window - 1))
        XCTAssertNil(approval.take())
    }
}

private struct FixedPasskey: DeviceKeys {
    func publicKey() throws -> String { "ed25519:11111111111111111111111111111111" }
}

/// Stands in for the passkey sheet and counts how often it was shown.
@MainActor
private final class CountingPasskey {
    private(set) var asked = 0
    let error: Error?

    init(error: Error? = nil) { self.error = error }

    var source: PasskeySource {
        PasskeySource { [self] _ in
            asked += 1
            if let error { throw error }
            return FixedPasskey()
        }
    }
}

/// An account on a chain that answers at once: whether this iPhone's key, the passkey's key and a backup are on it.
private actor ScriptedRecovery: AccountRecovering {
    private(set) var device: Bool
    private(set) var passkeyOn: Bool
    private let backup: Bool
    private(set) var calls: [String] = []

    init(device: Bool, passkeyOn: Bool, backup: Bool = false) {
        self.device = device
        self.passkeyOn = passkeyOn
        self.backup = backup
    }

    func accountName() async -> String? { "frank.fliq.near" }

    func state() async -> RecoveryState? {
        switch (device, backup) {
        case (true, true): .backedUp
        case (true, false): .notBackedUp
        case (false, true): .canRestore
        case (false, false): .cannotSign
        }
    }

    func backUp() async throws {}

    func restore() async throws {
        calls.append("restore()")
        guard backup else { throw RecoveryError.noBackup }
        device = true
    }

    func restore(with passkey: any DeviceKeys) async throws {
        calls.append("restore(with:)")
        guard passkeyOn else { throw RecoveryError.passkeyNotOnAccount }
        device = true
    }

    func addThisIPhone(to account: String, with passkey: any DeviceKeys) async throws {}

    func linkPasskey(_ passkey: any DeviceKeys) async throws -> Bool {
        calls.append("linkPasskey")
        guard device else { throw RecoveryError.noAccount }
        defer { passkeyOn = true }
        return !passkeyOn
    }

    func keys() async -> [AccountKey]? { nil }
    func remove(_ key: AccountKey) async throws {}
}
