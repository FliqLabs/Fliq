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

    func send(_ amount: TokenAmount, to recipient: DollarRecipient, onSigned: @Sendable () async -> Void) async throws -> RelayResult? {
        let draft = try await api.draftSend(to: recipient, usd: amount)
        try await approve(draft, onSigned: onSigned)
        return nil
    }

    /// This iPhone's key signs after Face ID, like a card payment. The first send sets the key up with one passkey
    /// approval; where there is no Secure Enclave, or the key was removed, the passkey signs as before.
    func approve(_ draft: DollarSendDraft, onSigned: @Sendable () async -> Void = {}) async throws {
        let result: DollarSendResult
        if Self.isSignOnly(draft.approval.body), let device = try await readyDeviceKey() {
            let body = draft.approval.body
            // Face ID runs inside the Secure Enclave signing. Saying no, or a failed face, moves nothing.
            guard let deviceStamp = try? await Task.detached(operation: { try device.stamp(body) }).value else {
                throw PasskeyError.cancelled
            }
            await onSigned()
            do {
                result = try await api.approveSend(id: draft.sendId, deviceStamp: deviceStamp)
            } catch APIError.server(let status, _) where status == 409 {
                DeviceSendKey.forget()
                result = try await api.approveSend(id: draft.sendId, stamp: try await stamp(draft.approval))
            }
        } else {
            let stamp = try await stamp(draft.approval)
            await onSigned()
            result = try await api.approveSend(id: draft.sendId, stamp: stamp)
        }
        if result.state == .failed { throw TransferError.refused("The send didn't go through") }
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
