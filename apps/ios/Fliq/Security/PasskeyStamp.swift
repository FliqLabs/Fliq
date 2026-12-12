import AuthenticationServices
import CryptoKit
import Foundation

/// Turnkey's `X-Stamp-WebAuthn`: the passkey signs the request body, and the API relays the stamp unchanged.
enum PasskeyStamp {
    // Turnkey's challenge is the hex SHA-256 of the exact body, passed as UTF-8 text, not the raw digest bytes.
    static func challenge(for body: String) -> Data {
        let hex = SHA256.hash(data: Data(body.utf8)).map { String(format: "%02x", $0) }.joined()
        return Data(hex.utf8)
    }

    static func encode(authenticatorData: Data, clientDataJSON: Data, credentialID: Data, signature: Data) throws -> String {
        let stamp = [
            "authenticatorData": authenticatorData.base64URL,
            "clientDataJson": clientDataJSON.base64URL,
            "credentialId": credentialID.base64URL,
            "signature": signature.base64URL,
        ]
        let data = try JSONSerialization.data(withJSONObject: stamp, options: [.sortedKeys])
        return String(decoding: data, as: UTF8.self)
    }
}

extension PasskeyAuthenticator {
    /// Face ID over the approval's body. Throws `PasskeyError.cancelled` when the person says no: nothing moves.
    func stamp(_ approval: DollarApproval) async throws -> String {
        let provider = ASAuthorizationPlatformPublicKeyCredentialProvider(relyingPartyIdentifier: approval.rpId)
        let request = provider.createCredentialAssertionRequest(challenge: PasskeyStamp.challenge(for: approval.body))
        request.userVerificationPreference = .required
        request.allowedCredentials = approval.credentialIds.compactMap(Data.init(base64URL:)).map {
            ASAuthorizationPlatformPublicKeyCredentialDescriptor(credentialID: $0)
        }
        guard let credential = try await authorize(request).credential as? ASAuthorizationPlatformPublicKeyCredentialAssertion else {
            throw PasskeyError.failed("No passkey was used.")
        }
        return try PasskeyStamp.encode(
            authenticatorData: credential.rawAuthenticatorData,
            clientDataJSON: credential.rawClientDataJSON,
            credentialID: credential.credentialID,
            signature: credential.signature
        )
    }
}

extension PasskeyAuthenticator {
    /// A stamp from a fresh authenticator, for flows that have no view holding one.
    @MainActor
    static func stampNow(_ approval: DollarApproval) async throws -> String {
        try await PasskeyAuthenticator().stamp(approval)
    }
}
