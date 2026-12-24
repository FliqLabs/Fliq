import { base64url, ApprovalCancelled } from "./passkey-stamp";

type Descriptor = { id: string; type: "public-key"; transports?: AuthenticatorTransport[] };
type CreationJson = Omit<PublicKeyCredentialCreationOptions, "challenge" | "user" | "excludeCredentials"> & {
  challenge: string;
  user: { id: string; name: string; displayName?: string };
  excludeCredentials?: Descriptor[];
};

const bytes = (value: string) =>
  Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), (character) => character.charCodeAt(0));

// Makes the passkey for POST /money/wallet from the options POST /money/wallet/options gave, and returns the
// attestation as JSON in the shape the API verifies, the same as passkey sign-up.
export async function makeWalletPasskey(options: Record<string, unknown>): Promise<unknown> {
  if (!window.isSecureContext || !window.PublicKeyCredential)
    throw new Error("This browser can't make a passkey. Try Safari or Chrome.");
  const json = options as unknown as CreationJson;
  let credential: PublicKeyCredential | null;
  try {
    credential = (await navigator.credentials.create({
      publicKey: {
        ...json,
        timeout: 180_000,
        challenge: bytes(json.challenge),
        user: { ...json.user, id: bytes(json.user.id), displayName: json.user.displayName?.trim() || json.user.name },
        excludeCredentials: json.excludeCredentials?.map((item) => ({ ...item, id: bytes(item.id) })),
      },
    })) as PublicKeyCredential | null;
  } catch (error) {
    if (error instanceof DOMException && ["NotAllowedError", "AbortError"].includes(error.name))
      throw new ApprovalCancelled();
    throw error;
  }
  if (!credential) throw new ApprovalCancelled();
  const response = credential.response as AuthenticatorAttestationResponse;
  return {
    id: credential.id,
    rawId: base64url(credential.rawId),
    type: credential.type,
    authenticatorAttachment: credential.authenticatorAttachment,
    clientExtensionResults: credential.getClientExtensionResults(),
    response: {
      clientDataJSON: base64url(response.clientDataJSON),
      attestationObject: base64url(response.attestationObject),
      transports: response.getTransports?.() ?? [],
    },
  };
}
