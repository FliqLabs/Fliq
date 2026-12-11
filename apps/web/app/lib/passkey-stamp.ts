export type WebAuthnStamp = {
  authenticatorData: string;
  clientDataJson: string;
  credentialId: string;
  signature: string;
};

export function base64url(bytes: ArrayBuffer | Uint8Array) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  view.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64url(value: string) {
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

// Turnkey's WebAuthn challenge is the hex SHA-256 of the exact request body, passed as UTF-8 text, not raw bytes.
export async function stampChallenge(body: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return new TextEncoder().encode(hex);
}

export function stampFrom(credential: {
  rawId: ArrayBuffer;
  response: { authenticatorData: ArrayBuffer; clientDataJSON: ArrayBuffer; signature: ArrayBuffer };
}): WebAuthnStamp {
  return {
    authenticatorData: base64url(credential.response.authenticatorData),
    clientDataJson: base64url(credential.response.clientDataJSON),
    credentialId: base64url(credential.rawId),
    signature: base64url(credential.response.signature),
  };
}

export class ApprovalCancelled extends Error {
  constructor() {
    super("You didn't approve it, so nothing moved.");
  }
}

export async function approveWithPasskey(approval: {
  body: string;
  rp_id: string;
  credential_ids: string[];
}): Promise<string> {
  if (!window.isSecureContext || !window.PublicKeyCredential)
    throw new Error("This browser can't use your passkey.");
  let credential: PublicKeyCredential | null;
  try {
    credential = (await navigator.credentials.get({
      publicKey: {
        challenge: await stampChallenge(approval.body),
        rpId: approval.rp_id,
        allowCredentials: approval.credential_ids.map((id) => ({
          type: "public-key",
          id: fromBase64url(id),
        })),
        userVerification: "required",
        timeout: 120_000,
      },
    })) as PublicKeyCredential | null;
  } catch (error) {
    if (error instanceof DOMException && ["NotAllowedError", "AbortError"].includes(error.name))
      throw new ApprovalCancelled();
    throw error;
  }
  if (!credential) throw new ApprovalCancelled();
  return JSON.stringify(stampFrom(credential as unknown as Parameters<typeof stampFrom>[0]));
}
