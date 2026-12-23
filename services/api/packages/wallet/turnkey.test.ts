import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  SOL_SEND_TYPE,
  TurnkeyError,
  agentUserBody,
  apiStamp,
  createTurnkeyClient,
  generateAgentKey,
  revokeAgentBody,
  type StampedRequest,
} from "./turnkey";

const ecdh = crypto.createECDH("prime256v1");
ecdh.generateKeys();
const apiKey = {
  privateKey: ecdh.getPrivateKey("hex").padStart(64, "0"),
  publicKey: ecdh.getPublicKey("hex", "compressed"),
};
const ORG = "00000000-0000-4000-8000-000000000001";
const SUB_ORG = "00000000-0000-4000-8000-000000000002";
const NOW = 1_797_000_000_000;

type Call = { url: string; headers: Record<string, string>; body: string };

function fakeFetch(answer: (call: Call) => { status?: number; json: unknown }) {
  const calls: Call[] = [];
  const doFetch = (async (url: string, init: RequestInit) => {
    const call = { url, headers: init.headers as Record<string, string>, body: String(init.body) };
    calls.push(call);
    const { status = 200, json } = answer(call);
    return new Response(JSON.stringify(json), { status });
  }) as unknown as typeof fetch;
  return { calls, doFetch };
}

function client(doFetch: typeof fetch) {
  return createTurnkeyClient({ organizationId: ORG, apiKey, fetch: doFetch, now: () => NOW });
}

function verifies(body: string, header: string): boolean {
  const stamp = JSON.parse(Buffer.from(header, "base64url").toString()) as {
    publicKey: string;
    scheme: string;
    signature: string;
  };
  const point = crypto.ECDH.convertKey(stamp.publicKey, "prime256v1", "hex", "hex", "uncompressed") as string;
  const raw = Buffer.from(point, "hex");
  const key = crypto.createPublicKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      x: raw.subarray(1, 33).toString("base64url"),
      y: raw.subarray(33).toString("base64url"),
    },
  });
  return (
    stamp.scheme === "SIGNATURE_SCHEME_TK_API_P256" &&
    crypto.verify("sha256", Buffer.from(body), key, Buffer.from(stamp.signature, "hex"))
  );
}

const passkey = {
  authenticatorName: "iPhone",
  challenge: "Y2hhbGxlbmdl",
  credentialId: "Y3JlZA",
  clientDataJson: "e30",
  attestationObject: "o2Nm",
  transports: ["AUTHENTICATOR_TRANSPORT_INTERNAL"],
};

function sendBody(overrides: Record<string, unknown> = {}, parameters: Record<string, unknown> = {}): string {
  return JSON.stringify({
    type: SOL_SEND_TYPE,
    timestampMs: String(NOW),
    organizationId: SUB_ORG,
    parameters: {
      unsignedTransaction: "00",
      signWiths: ["addr"],
      sponsor: true,
      caip2: "solana:mainnet",
      ...parameters,
    },
    ...overrides,
  });
}

function stamped(body: string): StampedRequest {
  return { body, stamp: { header: "X-Stamp-WebAuthn", value: "passkey-stamp" } };
}

describe("Turnkey API key stamp", () => {
  it("signs the exact body with the API key, so Turnkey can check it against the public key", () => {
    const body = JSON.stringify({ organizationId: ORG });
    const header = apiStamp(body, apiKey);
    expect(verifies(body, header)).toBe(true);
    expect(verifies(`${body} `, header)).toBe(false);
    expect(JSON.parse(Buffer.from(header, "base64url").toString()).publicKey).toBe(apiKey.publicKey);
  });
});

describe("Turnkey client", () => {
  it("asks who the key belongs to with a stamped request", async () => {
    const { calls, doFetch } = fakeFetch(() => ({
      json: { organizationId: ORG, organizationName: "Org", userId: "u" },
    }));
    expect(await client(doFetch).whoami()).toEqual({
      organizationId: ORG,
      organizationName: "Org",
      userId: "u",
    });
    expect(calls[0]!.url).toBe("https://api.turnkey.com/public/v1/query/whoami");
    expect(verifies(calls[0]!.body, calls[0]!.headers["X-Stamp"]!)).toBe(true);
  });

  it("creates a sub-organisation whose only root is the passkey, with one Solana account and email access off", async () => {
    const { calls, doFetch } = fakeFetch(() => ({
      json: {
        activity: {
          id: "act-1",
          status: "ACTIVITY_STATUS_COMPLETED",
          result: {
            // The shape Turnkey answered on mainnet on 14 Dec 2026 for a V8 activity.
            createSubOrganizationResultV8: {
              subOrganizationId: SUB_ORG,
              wallet: { walletId: "w-1", addresses: ["SoLAddr"] },
              rootUserIds: ["root-1"],
            },
          },
        },
      },
    }));
    const created = await client(doFetch).createSubOrganization({
      name: "usr_1",
      userName: "usr_1",
      passkey,
    });
    expect(created).toEqual({ subOrganizationId: SUB_ORG, walletId: "w-1", address: "SoLAddr" });
    expect(calls[0]!.url).toBe("https://api.turnkey.com/public/v1/submit/create_sub_organization");
    const body = JSON.parse(calls[0]!.body);
    expect(body).toMatchObject({
      type: "ACTIVITY_TYPE_CREATE_SUB_ORGANIZATION_V8",
      timestampMs: String(NOW),
      organizationId: ORG,
    });
    expect(body.parameters).toMatchObject({
      rootQuorumThreshold: 1,
      disableEmailRecovery: true,
      disableOtpEmailAuth: true,
    });
    expect(body.parameters.rootUsers).toHaveLength(1);
    expect(body.parameters.rootUsers[0].apiKeys).toEqual([]);
    expect(body.parameters.rootUsers[0].authenticators[0].attestation).toMatchObject({
      credentialId: "Y3JlZA",
      attestationObject: "o2Nm",
    });
    expect(body.parameters.wallet.accounts).toEqual([
      {
        curve: "CURVE_ED25519",
        pathFormat: "PATH_FORMAT_BIP32",
        path: "m/44'/501'/0'/0'",
        addressFormat: "ADDRESS_FORMAT_SOLANA",
      },
    ]);
    expect(verifies(calls[0]!.body, calls[0]!.headers["X-Stamp"]!)).toBe(true);
  });

  it("creates a Google account's sub-organisation with the phone's key and the Google identity as its root", async () => {
    const { calls, doFetch } = fakeFetch(() => ({
      json: {
        activity: {
          id: "act-g",
          status: "ACTIVITY_STATUS_COMPLETED",
          result: {
            createSubOrganizationResultV8: {
              subOrganizationId: SUB_ORG,
              wallet: { walletId: "w-1", addresses: ["SoLAddr"] },
              rootUserIds: ["root-1"],
            },
          },
        },
      },
    }));
    const publicKey = `02${"ab".repeat(32)}`;
    await client(doFetch).createSubOrganization({
      name: "usr_1",
      userName: "usr_1",
      apiKey: { publicKey, name: "fliq phone" },
      oauth: { providerName: "Google", oidcToken: "eyJ.id.token" },
    });
    const body = JSON.parse(calls[0]!.body);
    expect(body.parameters.rootUsers).toEqual([
      {
        userName: "usr_1",
        apiKeys: [{ apiKeyName: "fliq phone", publicKey, curveType: "API_KEY_CURVE_P256" }],
        authenticators: [],
        oauthProviders: [{ providerName: "Google", oidcToken: "eyJ.id.token" }],
      },
    ]);
    expect(body.parameters).toMatchObject({ rootQuorumThreshold: 1, disableOtpEmailAuth: true });
    expect(verifies(calls[0]!.body, calls[0]!.headers["X-Stamp"]!)).toBe(true);
  });

  it("adds a Google account's new phone key with oauth_login on its own sub-organisation, for a year", async () => {
    const { calls, doFetch } = fakeFetch(() => ({
      json: {
        activity: {
          id: "act-l",
          status: "ACTIVITY_STATUS_COMPLETED",
          result: { oauthLoginResult: { session: "eyJ.session" } },
        },
      },
    }));
    const publicKey = `03${"cd".repeat(32)}`;
    await client(doFetch).oauthLogin({ subOrganizationId: SUB_ORG, oidcToken: "eyJ.id.token", publicKey });
    expect(calls[0]!.url).toBe("https://api.turnkey.com/public/v1/submit/oauth_login");
    expect(JSON.parse(calls[0]!.body)).toEqual({
      type: "ACTIVITY_TYPE_OAUTH_LOGIN",
      timestampMs: String(NOW),
      organizationId: SUB_ORG,
      parameters: { oidcToken: "eyJ.id.token", publicKey, expirationSeconds: String(365 * 24 * 60 * 60) },
    });
    expect(verifies(calls[0]!.body, calls[0]!.headers["X-Stamp"]!)).toBe(true);

    const { doFetch: noSession } = fakeFetch(() => ({
      json: { activity: { id: "act-m", status: "ACTIVITY_STATUS_COMPLETED", result: {} } },
    }));
    await expect(
      client(noSession).oauthLogin({ subOrganizationId: SUB_ORG, oidcToken: "t", publicKey }),
    ).rejects.toBeInstanceOf(TurnkeyError);
  });

  it("treats an activity that is not completed as an error carrying its id", async () => {
    const { doFetch } = fakeFetch(() => ({
      json: { activity: { id: "act-2", status: "ACTIVITY_STATUS_CONSENSUS_NEEDED" } },
    }));
    const error = await client(doFetch)
      .createSubOrganization({ name: "n", userName: "n", passkey })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TurnkeyError);
    expect(error).toMatchObject({ activityId: "act-2" });
  });

  it("passes Turnkey's own error message through", async () => {
    const { doFetch } = fakeFetch(() => ({
      status: 400,
      json: { code: 3, message: "invalid organization id" },
    }));
    await expect(client(doFetch).whoami()).rejects.toMatchObject({
      message: "invalid organization id",
      status: 400,
    });
  });

  it("relays a passkey-stamped sponsored send unchanged and returns its status id", async () => {
    const { calls, doFetch } = fakeFetch(() => ({
      json: {
        activity: {
          id: "act-3",
          status: "ACTIVITY_STATUS_COMPLETED",
          result: { solSendTransactionResultV2: { sendTransactionStatusId: "st-1" } },
        },
      },
    }));
    const body = sendBody();
    expect(await client(doFetch).relaySolSend(stamped(body), SUB_ORG)).toEqual({
      sendTransactionStatusId: "st-1",
    });
    expect(calls[0]!.url).toBe("https://api.turnkey.com/public/v1/submit/sol_send_transaction");
    expect(calls[0]!.body).toBe(body);
    expect(calls[0]!.headers["X-Stamp-WebAuthn"]).toBe("passkey-stamp");
    expect(calls[0]!.headers["X-Stamp"]).toBeUndefined();
  });

  it.each([
    ["another activity type", sendBody({ type: "ACTIVITY_TYPE_CREATE_USERS_V3" })],
    ["another organisation", sendBody({ organizationId: ORG })],
    ["an unsponsored send", sendBody({}, { sponsor: false })],
    ["a body that is not JSON", "not json"],
  ])("refuses to relay %s and calls nothing", async (_, body) => {
    const { calls, doFetch } = fakeFetch(() => ({ json: {} }));
    await expect(client(doFetch).relaySolSend(stamped(body), SUB_ORG)).rejects.toBeInstanceOf(TurnkeyError);
    expect(calls).toHaveLength(0);
  });

  it("refuses a send without a passkey stamp", async () => {
    const { calls, doFetch } = fakeFetch(() => ({ json: {} }));
    const request = { body: sendBody(), stamp: { header: "X-Stamp-WebAuthn" as const, value: "" } };
    await expect(client(doFetch).relaySolSend(request, SUB_ORG)).rejects.toBeInstanceOf(TurnkeyError);
    expect(calls).toHaveLength(0);
  });

  it("reads a send's status from the user's sub-organisation", async () => {
    const { calls, doFetch } = fakeFetch(() => ({
      json: { txStatus: "INCLUDED", solana: { signature: "sig" } },
    }));
    expect(await client(doFetch).sendStatus(SUB_ORG, "st-1")).toEqual({
      status: "INCLUDED",
      signature: "sig",
      error: null,
    });
    expect(JSON.parse(calls[0]!.body)).toEqual({ organizationId: SUB_ORG, sendTransactionStatusId: "st-1" });
    expect(calls[0]!.url).toBe("https://api.turnkey.com/public/v1/query/get_send_transaction_status");
  });
});

describe("agent signers on the owner's wallet", () => {
  const passkey = (body: string): StampedRequest => ({
    body,
    stamp: { header: "X-Stamp-WebAuthn", value: "pk" },
  });

  it("relays the owner-stamped agent user to create_users and reads the new user id", async () => {
    const agent = generateAgentKey();
    const body = agentUserBody({
      subOrganizationId: SUB_ORG,
      agentName: "Ledger bot",
      publicKey: agent.publicKey,
      timestampMs: NOW,
    });
    const { calls, doFetch } = fakeFetch(() => ({
      json: {
        activity: {
          id: "a1",
          status: "ACTIVITY_STATUS_COMPLETED",
          result: { createUsersResult: { userIds: ["u-agent"] } },
        },
      },
    }));
    expect(await client(doFetch).relayOwnerActivity(passkey(body), SUB_ORG)).toEqual({
      type: "ACTIVITY_TYPE_CREATE_USERS_V4",
      userId: "u-agent",
    });
    expect(calls[0]?.url).toBe("https://api.turnkey.com/public/v1/submit/create_users");
    expect(calls[0]?.headers["X-Stamp-WebAuthn"]).toBe("pk");
    expect(calls[0]?.body).toBe(body);
    expect(JSON.parse(body).parameters.users[0].apiKeys[0]).toEqual({
      apiKeyName: "Ledger bot",
      publicKey: agent.publicKey,
      curveType: "API_KEY_CURVE_P256",
    });
  });

  it("relays nothing for another organisation, another activity type, or without a passkey stamp", async () => {
    const { calls, doFetch } = fakeFetch(() => ({ json: {} }));
    const revoke = revokeAgentBody({ subOrganizationId: SUB_ORG, agentUserId: "u", timestampMs: NOW });
    await expect(client(doFetch).relayOwnerActivity(passkey(revoke), "someone-else")).rejects.toThrow(
      TurnkeyError,
    );
    const other = JSON.stringify({ type: "ACTIVITY_TYPE_DELETE_SUB_ORGANIZATION", organizationId: SUB_ORG });
    await expect(client(doFetch).relayOwnerActivity(passkey(other), SUB_ORG)).rejects.toThrow(
      /cannot be relayed/,
    );
    await expect(
      client(doFetch).relayOwnerActivity(
        { body: revoke, stamp: { header: "X-Stamp-WebAuthn", value: "" } },
        SUB_ORG,
      ),
    ).rejects.toThrow(/passkey/);
    expect(calls).toHaveLength(0);
  });

  it("stamps an agent's send with the agent's own key, never fliq's", async () => {
    const agent = generateAgentKey();
    const body = JSON.stringify({
      type: SOL_SEND_TYPE,
      organizationId: SUB_ORG,
      parameters: { sponsor: true },
    });
    const { calls, doFetch } = fakeFetch(() => ({
      json: {
        activity: {
          id: "a2",
          status: "ACTIVITY_STATUS_COMPLETED",
          result: { solSendTransactionResultV2: { sendTransactionStatusId: "st-1" } },
        },
      },
    }));
    expect(await client(doFetch).agentSolSend(body, agent)).toEqual({ sendTransactionStatusId: "st-1" });
    const stamp = JSON.parse(Buffer.from(calls[0]!.headers["X-Stamp"] as string, "base64url").toString());
    expect(stamp.publicKey).toBe(agent.publicKey);
    expect(verifies(body, calls[0]!.headers["X-Stamp"] as string)).toBe(true);
  });
});
