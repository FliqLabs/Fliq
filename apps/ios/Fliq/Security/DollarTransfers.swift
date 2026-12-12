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

    func approve(_ draft: DollarSendDraft, onSigned: @Sendable () async -> Void = {}) async throws {
        let stamp = try await stamp(draft.approval)
        await onSigned()
        let result = try await api.approveSend(id: draft.sendId, stamp: stamp)
        if result.state == .failed { throw TransferError.refused("The send didn't go through") }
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
