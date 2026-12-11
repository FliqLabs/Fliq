import crypto from "node:crypto";

export const TURNKEY_BASE_URL = "https://api.turnkey.com";
export const SOLANA_PATH = "m/44'/501'/0'/0'";
export const SOL_SEND_TYPE = "ACTIVITY_TYPE_SOL_SEND_TRANSACTION_V2";
const SUB_ORG_TYPE = "ACTIVITY_TYPE_CREATE_SUB_ORGANIZATION_V8";
const COMPLETED = "ACTIVITY_STATUS_COMPLETED";
const MAX_MESSAGE_LENGTH = 200;

export type ApiKey = { publicKey: string; privateKey: string };

export type TurnkeyClientOptions = {
  organizationId: string;
  apiKey: ApiKey;
  baseUrl?: string;
  fetch?: typeof fetch;
  now?: () => number;
};

export type PasskeyAttestation = {
  authenticatorName: string;
  challenge: string;
  credentialId: string;
  clientDataJson: string;
  attestationObject: string;
  transports: string[];
};

export type CreatedSubOrganization = { subOrganizationId: string; walletId: string; address: string };

// The body and the passkey stamp exactly as the user's device signed them; one changed byte invalidates the stamp.
export type StampedRequest = { body: string; stamp: { header: "X-Stamp-WebAuthn"; value: string } };

export type SendStatus = { status: string; signature: string | null; error: string | null };

export class TurnkeyError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly activityId: string | null = null,
  ) {
    super(message);
    this.name = "TurnkeyError";
  }
}

export type TurnkeyClient = {
  whoami(): Promise<{ organizationId: string; organizationName: string; userId: string }>;
  createSubOrganization(input: {
    name: string;
    userName: string;
    passkey: PasskeyAttestation;
  }): Promise<CreatedSubOrganization>;
  relaySolSend(
    stamped: StampedRequest,
    subOrganizationId: string,
  ): Promise<{ sendTransactionStatusId: string }>;
  sendStatus(subOrganizationId: string, sendTransactionStatusId: string): Promise<SendStatus>;
};

export function apiStamp(body: string, apiKey: ApiKey): string {
  const signature = crypto
    .sign("sha256", Buffer.from(body), privateKeyObject(apiKey.privateKey))
    .toString("hex");
  const stamp = { publicKey: apiKey.publicKey, scheme: "SIGNATURE_SCHEME_TK_API_P256", signature };
  return Buffer.from(JSON.stringify(stamp)).toString("base64url");
}

function privateKeyObject(privateKeyHex: string): crypto.KeyObject {
  const d = Buffer.from(privateKeyHex, "hex");
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.setPrivateKey(d);
  const point = ecdh.getPublicKey();
  return crypto.createPrivateKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      d: d.toString("base64url"),
      x: point.subarray(1, 33).toString("base64url"),
      y: point.subarray(33).toString("base64url"),
    },
  });
}

export function createTurnkeyClient(options: TurnkeyClientOptions): TurnkeyClient {
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const baseUrl = (options.baseUrl ?? TURNKEY_BASE_URL).replace(/\/+$/, "");

  async function post(path: string, body: string, header: [string, string]): Promise<unknown> {
    const response = await doFetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", [header[0]]: header[1] },
      body,
    });
    const text = await response.text();
    if (!response.ok) throw new TurnkeyError(errorMessage(text, response.status), response.status);
    return parse(text);
  }

  function signed(path: string, payload: unknown): Promise<unknown> {
    const body = JSON.stringify(payload);
    return post(path, body, ["X-Stamp", apiStamp(body, options.apiKey)]);
  }

  return {
    async whoami() {
      const result = (await signed("/public/v1/query/whoami", {
        organizationId: options.organizationId,
      })) as {
        organizationId: string;
        organizationName: string;
        userId: string;
      };
      return {
        organizationId: result.organizationId,
        organizationName: result.organizationName,
        userId: result.userId,
      };
    },

    async createSubOrganization({ name, userName, passkey }) {
      const activity = completed(
        await signed("/public/v1/submit/create_sub_organization", {
          type: SUB_ORG_TYPE,
          timestampMs: String(now()),
          organizationId: options.organizationId,
          parameters: {
            subOrganizationName: name,
            rootUsers: [
              {
                userName,
                apiKeys: [],
                authenticators: [
                  {
                    authenticatorName: passkey.authenticatorName,
                    challenge: passkey.challenge,
                    attestation: {
                      credentialId: passkey.credentialId,
                      clientDataJson: passkey.clientDataJson,
                      attestationObject: passkey.attestationObject,
                      transports: passkey.transports,
                    },
                  },
                ],
                oauthProviders: [],
              },
            ],
            rootQuorumThreshold: 1,
            wallet: {
              walletName: "fliq",
              accounts: [
                {
                  curve: "CURVE_ED25519",
                  pathFormat: "PATH_FORMAT_BIP32",
                  path: SOLANA_PATH,
                  addressFormat: "ADDRESS_FORMAT_SOLANA",
                },
              ],
            },
            // Email OTP grants full access to the wallet, so the passkey is the only way in (docs/adr/0002).
            disableEmailRecovery: true,
            disableOtpEmailAuth: true,
          },
        }),
      );
      const result = activity.result?.createSubOrganizationResultV9 as
        | { subOrganizationId?: string; wallet?: { walletId?: string; addresses?: string[] } }
        | undefined;
      const address = result?.wallet?.addresses?.[0];
      if (!result?.subOrganizationId || !result.wallet?.walletId || !address)
        throw new TurnkeyError("Turnkey created no Solana wallet", null, activity.id);
      return { subOrganizationId: result.subOrganizationId, walletId: result.wallet.walletId, address };
    },

    async relaySolSend(stamped, subOrganizationId) {
      assertRelayable(stamped, subOrganizationId);
      const activity = completed(
        await post("/public/v1/submit/sol_send_transaction", stamped.body, [
          stamped.stamp.header,
          stamped.stamp.value,
        ]),
      );
      const id = (
        activity.result?.solSendTransactionResultV2 as { sendTransactionStatusId?: string } | undefined
      )?.sendTransactionStatusId;
      if (!id) throw new TurnkeyError("Turnkey returned no send status id", null, activity.id);
      return { sendTransactionStatusId: id };
    },

    async sendStatus(subOrganizationId, sendTransactionStatusId) {
      const result = (await signed("/public/v1/query/get_send_transaction_status", {
        organizationId: subOrganizationId,
        sendTransactionStatusId,
      })) as { txStatus?: string; solana?: { signature?: string }; error?: { message?: string } };
      return {
        status: result.txStatus ?? "UNKNOWN",
        signature: result.solana?.signature || null,
        error: result.error?.message || null,
      };
    },
  };
}

// The server only forwards what the user's passkey signed, and only a sponsored Solana send from that user's own
// sub-organisation, so the relay cannot be used to reach any other Turnkey endpoint or organisation.
export function assertRelayable(stamped: StampedRequest, subOrganizationId: string): void {
  if (stamped.stamp.header !== "X-Stamp-WebAuthn" || !stamped.stamp.value)
    throw new TurnkeyError("A passkey stamp is required", 400);
  const body = parse(stamped.body) as {
    type?: unknown;
    organizationId?: unknown;
    parameters?: { sponsor?: unknown };
  } | null;
  if (body?.type !== SOL_SEND_TYPE) throw new TurnkeyError("Only a Solana send can be relayed", 400);
  if (body.organizationId !== subOrganizationId)
    throw new TurnkeyError("The send is not from this user's wallet", 403);
  if (body.parameters?.sponsor !== true) throw new TurnkeyError("Only a sponsored send can be relayed", 400);
}

type Activity = { id: string | null; status: string | null; result: Record<string, unknown> | null };

function completed(response: unknown): Activity {
  const activity = (
    response as { activity?: { id?: string; status?: string; result?: Record<string, unknown> } } | null
  )?.activity;
  const id = activity?.id ?? null;
  const status = activity?.status ?? null;
  if (status !== COMPLETED) throw new TurnkeyError(`Turnkey activity is ${status ?? "missing"}`, null, id);
  return { id, status, result: activity?.result ?? null };
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function errorMessage(text: string, status: number): string {
  const message = (parse(text) as { message?: unknown } | null)?.message;
  return (typeof message === "string" ? message : `Turnkey answered ${status}`).slice(0, MAX_MESSAGE_LENGTH);
}
