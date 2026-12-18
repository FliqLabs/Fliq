import Foundation

/// Sends on the dollar wallet: the API drafts the send, the passkey stamps that exact request, and the API submits
/// it. No device key or relayer is involved, so the NEAR signing steps are skipped.
struct DollarTransfers: VaultTransfers {
    let api: any DollarAPI
    let stamp: @Sendable (DollarApproval) async throws -> String

    var signsWithDeviceKey: Bool { false }

    func send(_ amount: TokenAmount, to recipient: String) async throws -> RelayResult? {
        try await send(amount, to: recipient, onSigned: {})
    }

    func send(_ amount: TokenAmount, to recipient: String, onSigned: @Sendable () async -> Void) async throws -> RelayResult? {
        try await send(amount, to: .person(recipient), onSigned: onSigned)
    }

    /// Returns once the send has landed. An approval whose answer was lost may still have gone out, so it is looked up,
    /// never reported as "nothing moved": paying again would pay twice.
    func send(_ amount: TokenAmount, to recipient: DollarRecipient, onSigned: @Sendable () async -> Void) async throws -> RelayResult? {
        let draft = try await api.draftSend(to: recipient, usd: amount)
        let signed = Signed()
        do {
            try await approve(draft) {
                await signed.mark()
                await onSigned()
            }
        } catch {
            guard await signed.isMarked, !Self.isAnswer(error) else { throw error }
        }
        try await landed(draft.sendId)
        return nil
    }

    /// The server answered, so it said what happened: nothing was sent.
    private static func isAnswer(_ error: Error) -> Bool {
        switch error {
        case APIError.server, APIError.refused, TransferError.refused, PasskeyError.cancelled: true
        default: false
        }
    }

    /// Solana confirms in seconds. Past about a minute it is still worth waiting for, not retrying.
    private func landed(_ sendId: String, tries: Int = 30) async throws {
        for attempt in 0..<tries {
            if attempt > 0 { try await Task.sleep(for: .seconds(2)) }
            guard let status = try? await api.sendStatus(id: sendId) else { continue }
            if status.isConfirmed { return }
            if status.isFailed { throw TransferError.refused("The send didn't go through") }
        }
        throw TransferError.stillPending
    }

    private actor Signed {
        private(set) var isMarked = false
        func mark() { isMarked = true }
    }

    /// This iPhone's key signs after Face ID, like a card payment. The first send sets the key up with one passkey
    /// approval; where there is no Secure Enclave, or the key was removed, the passkey signs as before.
    ///
    /// Reading Confirm can outlast what there was to sign, so an older draft is renewed first, and one that ran out on
    /// the way is renewed and signed once more.
    func approve(_ draft: DollarSendDraft, onSigned: @Sendable () async -> Void = {}) async throws {
        var approval = draft.approval
        if Date.now.timeIntervalSince(draft.receivedAt) > Self.staysFresh { approval = try await renewed(draft) }
        let result: DollarSendResult
        do {
            result = try await sign(draft.sendId, approval, onSigned: onSigned)
        } catch APIError.server(_, let detail) where detail.code == Self.expired {
            result = try await sign(draft.sendId, try await renewed(draft), onSigned: onSigned)
        }
        if result.state == .failed { throw TransferError.refused("The send didn't go through") }
    }

    /// Leaves room for Face ID and a slow connection.
    static let staysFresh: TimeInterval = 8
    static let expired = "send_expired"

    private func renewed(_ draft: DollarSendDraft) async throws -> DollarApproval {
        do {
            return try await api.renewSend(id: draft.sendId).approval
        } catch APIError.server(let status, let detail) where status == 409 || detail.code == Self.expired {
            throw APIError.server(status: status, detail)
        } catch {
            // Not being able to renew is no reason to stop a send that may still be good.
            return draft.approval
        }
    }

    private func sign(_ id: String, _ approval: DollarApproval, onSigned: @Sendable () async -> Void) async throws -> DollarSendResult {
        guard Self.isSignOnly(approval.body), let device = try await readyDeviceKey() else {
            let stamp = try await stamp(approval)
            await onSigned()
            return try await api.approveSend(id: id, stamp: stamp)
        }
        // Face ID runs inside the Secure Enclave signing. Saying no, or a failed face, moves nothing.
        guard let deviceStamp = try? await Task.detached(operation: { try device.stamp(approval.body) }).value else {
            throw PasskeyError.cancelled
        }
        await onSigned()
        do {
            return try await api.approveSend(id: id, deviceStamp: deviceStamp)
        } catch APIError.server(let status, let detail) where status == 409 && detail.message.contains("Set up this iPhone") {
            // Only the server's "this key is not active" answer drops the key. A wallet refusal is also a 409.
            DeviceSendKey.forget()
            return try await api.approveSend(id: id, stamp: try await stamp(approval))
        }
    }

    /// The active key, or a new one the passkey approves now, once. Nil when it can't be set up: the passkey signs.
    /// Saying no to the passkey stops the send, so the person is never asked twice for one payment.
    private func readyDeviceKey() async throws -> DeviceSendKey? {
        guard let key = DeviceSendKey.load() else { return nil }
        if key.isActive { return key }
        do {
            var state = try await api.startDeviceKey(publicKey: key.publicKeyHex)
            if !state.isActive, let approval = state.approval {
                state = try await api.approveDeviceKey(id: state.deviceKeyId, stamp: try await stamp(approval))
            }
            guard state.isActive else { return nil }
            key.markActive()
            return key
        } catch PasskeyError.cancelled {
            throw PasskeyError.cancelled
        } catch {
            return nil
        }
    }

    /// Only sign-only sends can be approved by this iPhone's key; anything else keeps the passkey.
    static func isSignOnly(_ body: String) -> Bool {
        body.contains("\"ACTIVITY_TYPE_SIGN_TRANSACTION_V2\"")
    }

    /// Cash-outs on the dollar wallet are drafted and approved like any send, never released from a vault.
    func release(_ payout: Payout) async throws -> RelayResult? {
        throw TransferError.notSetUp
    }
}

extension VaultTransfers {
    /// False for the dollar wallet, whose passkey signs each send itself.
    var signsWithDeviceKey: Bool { true }
}
