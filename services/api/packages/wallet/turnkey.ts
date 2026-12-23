import crypto from "node:crypto";

export const TURNKEY_BASE_URL = "https://api.turnkey.com";
export const SOLANA_PATH = "m/44'/501'/0'/0'";
export const SOL_SEND_TYPE = "ACTIVITY_TYPE_SOL_SEND_TRANSACTION_V2";
// Sign only: Turnkey returns the signed transaction and fliq's fee payer adds its signature and sends it.
export const SIGN_TX_TYPE = "ACTIVITY_TYPE_SIGN_TRANSACTION_V2";
const SUB_ORG_TYPE = "ACTIVITY_TYPE_CREATE_SUB_ORGANIZATION_V8";
// Adds a phone's key to a Google account's wallet: Turnkey checks the id token against Google and matches the user
// by its iss, sub and aud. The key is a session key, so it expires.
export const OAUTH_LOGIN_TYPE = "ACTIVITY_TYPE_OAUTH_LOGIN";
// A year: the longest fliq lets a Google session key sign before the phone must sign in with Google again.
export const OAUTH_KEY_SECONDS = 365 * 24 * 60 * 60;
export const CREATE_USERS_TYPE = "ACTIVITY_TYPE_CREATE_USERS_V4";
export const CREATE_POLICY_TYPE = "ACTIVITY_TYPE_CREATE_POLICY_V3";
export const DELETE_USERS_TYPE = "ACTIVITY_TYPE_DELETE_USERS";
// Adds this iPhone's Secure Enclave key to the wallet's own user, so sends need Face ID, not the passkey sheet.
export const CREATE_API_KEYS_TYPE = "ACTIVITY_TYPE_CREATE_API_KEYS_V2";
// Activities the owner's passkey approves for an agent, and where each one is submitted.
const OWNER_PATHS: Record<string, string> = {
  [CREATE_USERS_TYPE]: "/public/v1/submit/create_users",
  [CREATE_POLICY_TYPE]: "/public/v1/submit/create_policy",
  [DELETE_USERS_TYPE]: "/public/v1/submit/delete_users",
  [CREATE_API_KEYS_TYPE]: "/public/v1/submit/create_api_keys",
};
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

// Who owns a new wallet: the passkey the phone just made, or, for a Google account, the phone's own P-256 key with
// the Google identity next to it so another phone can be added later with OAUTH_LOGIN.
export type RootCredential =
  | { passkey: PasskeyAttestation }
  | { apiKey: { publicKey: string; name: string }; oauth: { providerName: string; oidcToken: string } };

// The body and the passkey stamp exactly as the user's device signed them; one changed byte invalidates the stamp.
// X-Stamp-WebAuthn is the passkey; X-Stamp is this iPhone's device key.
export type StampedRequest = {
  body: string;
  stamp: { header: "X-Stamp-WebAuthn" | "X-Stamp"; value: string };
};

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
  createSubOrganization(
    input: { name: string; userName: string } & RootCredential,
  ): Promise<CreatedSubOrganization>;
  oauthLogin(input: { subOrganizationId: string; oidcToken: string; publicKey: string }): Promise<void>;
  relaySolSend(
    stamped: StampedRequest,
    subOrganizationId: string,
  ): Promise<{ sendTransactionStatusId: string }>;
  sendStatus(subOrganizationId: string, sendTransactionStatusId: string): Promise<SendStatus>;
  relaySolSign(
    stamped: StampedRequest,
    wallet: { subOrganizationId: string; address: string },
  ): Promise<string>;
  relayOwnerActivity(stamped: StampedRequest, subOrganizationId: string): Promise<OwnerActivityResult>;
  // The wallet's own user: the one the passkey belongs to, the only member of its root quorum.
  rootUserId(subOrganizationId: string): Promise<string>;
  agentSolSend(body: string, agentKey: ApiKey): Promise<{ sendTransactionStatusId: string }>;
};

export type OwnerActivityResult =
  | { type: typeof CREATE_USERS_TYPE; userId: string }
  | { type: typeof CREATE_POLICY_TYPE; policyId: string }
  | { type: typeof DELETE_USERS_TYPE; userIds: string[] }
  | { type: typeof CREATE_API_KEYS_TYPE; apiKeyIds: string[] };

// An agent signs with its own P-256 API key, never the owner's passkey. Turnkey takes the compressed public key.
export function generateAgentKey(): ApiKey {
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    publicKey: ecdh.getPublicKey("hex", "compressed"),
    privateKey: ecdh.getPrivateKey("hex").padStart(64, "0"),
  };
}

export function agentUserBody(input: {
  subOrganizationId: string;
  agentName: string;
  publicKey: string;
  timestampMs: number;
}): string {
  return JSON.stringify({
    type: CREATE_USERS_TYPE,
    timestampMs: String(input.timestampMs),
    organizationId: input.subOrganizationId,
    parameters: {
      users: [
        {
          userName: input.agentName,
          apiKeys: [
            { apiKeyName: input.agentName, publicKey: input.publicKey, curveType: "API_KEY_CURVE_P256" },
          ],
          authenticators: [],
          oauthProviders: [],
        },
      ],
    },
  });
}

// The agent may only sign one USDC TransferChecked out of the owner's wallet, at most capUnits, with an optional
// memo. Turnkey reads the mint only from TransferChecked, so a plain Transfer has no mint and is refused.
export function agentPolicyBody(input: {
  subOrganizationId: string;
  agentUserId: string;
  owner: string;
  mint: string;
  capUnits: bigint;
  programs: readonly string[];
  timestampMs: number;
}): string {
  const programs = input.programs.map((program) => `p == '${program}'`).join(" || ");
  return JSON.stringify({
    type: CREATE_POLICY_TYPE,
    timestampMs: String(input.timestampMs),
    organizationId: input.subOrganizationId,
    parameters: {
      policyName: `fliq agent ${input.agentUserId}`,
      effect: "EFFECT_ALLOW",
      consensus: `approvers.any(user, user.id == '${input.agentUserId}')`,
      condition:
        `solana.tx.spl_transfers.count() == 1 && ` +
        `solana.tx.spl_transfers.all(t, t.owner == '${input.owner}' && t.token_mint == '${input.mint}' && t.amount <= ${input.capUnits}) && ` +
        `solana.tx.program_keys.all(p, ${programs})`,
      notes: "Set by fliq when the owner approved this agent",
    },
  });
}

// A Secure Enclave P-256 key from the user's iPhone, added to their own wallet user. Like the passkey it never leaves
// the phone and needs Face ID for each use; unlike it, iOS asks with Face ID alone, not the passkey sheet.
export function deviceKeyBody(input: {
  subOrganizationId: string;
  userId: string;
  publicKey: string;
  name: string;
  timestampMs: number;
}): string {
  return JSON.stringify({
    type: CREATE_API_KEYS_TYPE,
    timestampMs: String(input.timestampMs),
    organizationId: input.subOrganizationId,
    parameters: {
      apiKeys: [{ apiKeyName: input.name, publicKey: input.publicKey, curveType: "API_KEY_CURVE_P256" }],
      userId: input.userId,
    },
  });
}

// The public key inside a device X-Stamp, so fliq relays only stamps from a key it knows belongs to this user.
export function stampPublicKey(stamp: string): string | null {
  try {
    const parsed = JSON.parse(Buffer.from(stamp, "base64url").toString("utf8")) as {
      publicKey?: unknown;
      scheme?: unknown;
    };
    return parsed.scheme === "SIGNATURE_SCHEME_TK_API_P256" && typeof parsed.publicKey === "string"
      ? parsed.publicKey
      : null;
  } catch {
    return null;
  }
}

export function revokeAgentBody(input: {
  subOrganizationId: string;
  agentUserId: string;
  timestampMs: number;
}): string {
  return JSON.stringify({
    type: DELETE_USERS_TYPE,
    timestampMs: String(input.timestampMs),
    organizationId: input.subOrganizationId,
    parameters: { userIds: [input.agentUserId] },
  });
}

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

    async createSubOrganization({ name, userName, ...credential }) {
      const activity = completed(
        await signed("/public/v1/submit/create_sub_organization", {
          type: SUB_ORG_TYPE,
          timestampMs: String(now()),
          organizationId: options.organizationId,
          parameters: {
            subOrganizationName: name,
            rootUsers: [{ userName, ...rootUserCredentials(credential) }],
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
      const result = activity.result?.createSubOrganizationResultV8 as
        | { subOrganizationId?: string; wallet?: { walletId?: string; addresses?: string[] } }
        | undefined;
      const address = result?.wallet?.addresses?.[0];
      if (!result?.subOrganizationId || !result.wallet?.walletId || !address)
        throw new TurnkeyError("Turnkey created no Solana wallet", null, activity.id);
      return { subOrganizationId: result.subOrganizationId, walletId: result.wallet.walletId, address };
    },

    async oauthLogin({ subOrganizationId, oidcToken, publicKey }) {
      const activity = completed(
        await signed("/public/v1/submit/oauth_login", {
          type: OAUTH_LOGIN_TYPE,
          timestampMs: String(now()),
          organizationId: subOrganizationId,
          parameters: { oidcToken, publicKey, expirationSeconds: String(OAUTH_KEY_SECONDS) },
        }),
      );
      const session = (activity.result?.oauthLoginResult as { session?: string } | undefined)?.session;
      if (!session) throw new TurnkeyError("Turnkey opened no session for this key", null, activity.id);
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

    async relaySolSign(stamped, wallet) {
      assertSignRelayable(stamped, wallet);
      const activity = completed(
        await post("/public/v1/submit/sign_transaction", stamped.body, [
          stamped.stamp.header,
          stamped.stamp.value,
        ]),
      );
      const signedTransaction = (
        activity.result?.signTransactionResult as { signedTransaction?: string } | undefined
      )?.signedTransaction;
      if (!signedTransaction)
        throw new TurnkeyError("Turnkey returned no signed transaction", null, activity.id);
      return signedTransaction;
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

    async relayOwnerActivity(stamped, subOrganizationId) {
      const type = assertOwnerRelayable(stamped, subOrganizationId);
      const activity = completed(
        await post(OWNER_PATHS[type] as string, stamped.body, [stamped.stamp.header, stamped.stamp.value]),
      );
      const result = activity.result ?? {};
      if (type === CREATE_USERS_TYPE) {
        const userId = (result.createUsersResult as { userIds?: string[] } | undefined)?.userIds?.[0];
        if (!userId) throw new TurnkeyError("Turnkey created no agent user", null, activity.id);
        return { type, userId };
      }
      if (type === CREATE_POLICY_TYPE) {
        const policyId = (result.createPolicyResult as { policyId?: string } | undefined)?.policyId;
        if (!policyId) throw new TurnkeyError("Turnkey created no policy", null, activity.id);
        return { type, policyId };
      }
      if (type === CREATE_API_KEYS_TYPE) {
        const apiKeyIds =
          (result.createApiKeysResult as { apiKeyIds?: string[] } | undefined)?.apiKeyIds ?? [];
        if (apiKeyIds.length === 0) throw new TurnkeyError("Turnkey added no device key", null, activity.id);
        return { type, apiKeyIds };
      }
      const userIds = (result.deleteUsersResult as { userIds?: string[] } | undefined)?.userIds ?? [];
      return { type: DELETE_USERS_TYPE, userIds };
    },

    async rootUserId(subOrganizationId) {
      const result = (await signed("/public/v1/query/get_organization", {
        organizationId: subOrganizationId,
      })) as {
        organizationData?: { rootQuorum?: { userIds?: string[] } };
      };
      const userId = result.organizationData?.rootQuorum?.userIds?.[0];
      if (!userId) throw new TurnkeyError("The wallet has no owner", null);
      return userId;
    },

    async agentSolSend(body, agentKey) {
      const parsed = parse(body) as { type?: unknown } | null;
      if (parsed?.type !== SOL_SEND_TYPE) throw new TurnkeyError("An agent can only send", 400);
      const activity = completed(
        await post("/public/v1/submit/sol_send_transaction", body, ["X-Stamp", apiStamp(body, agentKey)]),
      );
      const id = (
        activity.result?.solSendTransactionResultV2 as { sendTransactionStatusId?: string } | undefined
      )?.sendTransactionStatusId;
      if (!id) throw new TurnkeyError("Turnkey returned no send status id", null, activity.id);
      return { sendTransactionStatusId: id };
    },
  };
}

function rootUserCredentials(credential: RootCredential) {
  if ("passkey" in credential) {
    const { passkey } = credential;
    return {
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
    };
  }
  return {
    apiKeys: [
      {
        apiKeyName: credential.apiKey.name,
        publicKey: credential.apiKey.publicKey,
        curveType: "API_KEY_CURVE_P256",
      },
    ],
    authenticators: [],
    oauthProviders: [{ providerName: credential.oauth.providerName, oidcToken: credential.oauth.oidcToken }],
  };
}

// Only the three agent activities, only on the owner's own sub-organisation, and only with a passkey stamp.
export function assertOwnerRelayable(stamped: StampedRequest, subOrganizationId: string): string {
  if (stamped.stamp.header !== "X-Stamp-WebAuthn" || !stamped.stamp.value)
    throw new TurnkeyError("A passkey stamp is required", 400);
  const body = parse(stamped.body) as { type?: unknown; organizationId?: unknown } | null;
  const type = typeof body?.type === "string" ? body.type : "";
  if (!OWNER_PATHS[type]) throw new TurnkeyError("This activity cannot be relayed", 400);
  if (body?.organizationId !== subOrganizationId)
    throw new TurnkeyError("The activity is not for this user's wallet", 403);
  return type;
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

// Only a Solana sign request from the user's own wallet, stamped by their passkey. The result is never broadcast as
// is: fliq co-signs it only if it is the exact transaction fliq prepared (sendCoSigned).
export function assertSignRelayable(
  stamped: StampedRequest,
  wallet: { subOrganizationId: string; address: string },
): void {
  if (!["X-Stamp-WebAuthn", "X-Stamp"].includes(stamped.stamp.header) || !stamped.stamp.value)
    throw new TurnkeyError("A passkey or device stamp is required", 400);
  const body = parse(stamped.body) as {
    type?: unknown;
    organizationId?: unknown;
    parameters?: { signWith?: unknown; type?: unknown };
  } | null;
  if (body?.type !== SIGN_TX_TYPE) throw new TurnkeyError("Only a Solana signature can be relayed", 400);
  if (body.organizationId !== wallet.subOrganizationId || body.parameters?.signWith !== wallet.address)
    throw new TurnkeyError("The request is not for this user's wallet", 403);
  if (body.parameters?.type !== "TRANSACTION_TYPE_SOLANA")
    throw new TurnkeyError("Only a Solana transaction can be signed", 400);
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
