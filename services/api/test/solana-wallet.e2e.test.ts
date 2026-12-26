import { createHash, createSign, generateKeyPairSync, randomBytes, type JsonWebKey } from "node:crypto";
import { isoBase64URL, isoCBOR } from "@simplewebauthn/server/helpers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MockVault } from "../packages/chains/vault/index.js";
import { MockProvisioner } from "../apps/api/src/accounts.js";
import { buildApp } from "../apps/api/src/app.js";
import type { EmailSender } from "../apps/api/src/auth/email-links.js";
import { GoogleTokenVerifier, keyNonce } from "../apps/api/src/auth/google.js";
import { loadConfig } from "../apps/api/src/config.js";
import { createDatabase, unitOf } from "../apps/api/src/db.js";
import { createHandlers } from "../apps/api/src/handlers.js";
import { DEFAULT_VELOCITY } from "../apps/api/src/payouts.js";
import { sandboxAdapters } from "../apps/api/src/sandbox.js";
import { attestationFrom, createSolanaWallets } from "../apps/api/src/solana-wallet.js";
import { createSolanaTopUps } from "../apps/api/src/solana-topups.js";
import { createTopUpBridge } from "../apps/api/src/topup-bridge.js";
import type { Burn, BaseHop, Iris, ReceiptStatus } from "../packages/chains/base/index.js";
import { getBase58Decoder } from "@solana/kit";
import { createAgentSigners } from "../apps/api/src/solana-agents.js";
import type { OnrampRequest } from "../packages/providers/paycrest/onramp.js";
import { ProviderError } from "../packages/providers/errors.js";
import { createWebhookHandler } from "../apps/api/src/webhooks.js";
import { encrypt, keyedHash } from "../packages/db/src/crypto.js";
import { DEFAULT_ROUTING_CONFIG, NO_SIGNALS } from "../packages/domain/routing.js";
import type { OrderStatus, ProviderAdapter, QuoteRequest } from "../packages/providers/types.js";
import {
  usdcAccountOf,
  SolanaError,
  TurnkeyError,
  type StampedRequest,
  type Wallet,
  type WalletOpening,
  type WalletService,
} from "../packages/wallet/index.js";

// A WebAuthn registration with "none" attestation, as a phone sends it, for the given creation options.
function noneAttestation(options: { challenge: string }, rpId: string, origin: string) {
  const credentialId = randomBytes(16);
  const coseKey = new Map<number, number | Uint8Array>([
    [1, 2],
    [3, -7],
    [-1, 1],
    [-2, randomBytes(32)],
    [-3, randomBytes(32)],
  ]);
  const counter = Buffer.alloc(4);
  const idLength = Buffer.alloc(2);
  idLength.writeUInt16BE(credentialId.length);
  const authData = Buffer.concat([
    createHash("sha256").update(rpId).digest(),
    Buffer.from([0x45]),
    counter,
    Buffer.alloc(16),
    idLength,
    credentialId,
    Buffer.from(isoCBOR.encode(coseKey)),
  ]);
  const clientData = JSON.stringify({ type: "webauthn.create", challenge: options.challenge, origin });
  const id = isoBase64URL.fromBuffer(credentialId);
  return {
    id,
    rawId: id,
    type: "public-key",
    response: {
      clientDataJSON: isoBase64URL.fromUTF8String(clientData),
      attestationObject: isoBase64URL.fromBuffer(
        isoCBOR.encode(
          new Map<string, unknown>([
            ["fmt", "none"],
            ["attStmt", new Map()],
            ["authData", authData],
          ]) as never,
        ),
      ),
      transports: ["internal"],
    },
    clientExtensionResults: {},
  };
}

// Throwaway local database only; Prisma loads .env, which may point at a shared one.
const enabled =
  /@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? "") &&
  Boolean(process.env.FLIQ_ACCESS_SECRET);

const START = new Date("2026-12-12T09:00:00Z");
const DOLLAR = 1_000_000n;
// Made-up addresses with the right shape.
const PAYCREST_ADDRESS = "So11111111111111111111111111111111111111112";

describe("turning a WebAuthn registration into Turnkey's attestation", () => {
  const clientData = Buffer.from(
    JSON.stringify({ type: "webauthn.create", challenge: "Y2hhbGxlbmdl" }),
  ).toString("base64url");

  it("reads the challenge from clientDataJSON and names transports as Turnkey does", () => {
    const attestation = attestationFrom({
      id: "cred-1",
      response: { attestationObject: "o", clientDataJSON: clientData, transports: ["internal", "hybrid"] },
    });
    expect(attestation).toEqual({
      authenticatorName: "fliq passkey",
      challenge: "Y2hhbGxlbmdl",
      credentialId: "cred-1",
      clientDataJson: clientData,
      attestationObject: "o",
      transports: ["AUTHENTICATOR_TRANSPORT_INTERNAL", "AUTHENTICATOR_TRANSPORT_HYBRID"],
    });
  });

  it("refuses a response with no attestation or no challenge", () => {
    expect(() => attestationFrom({ id: "c", response: { clientDataJSON: clientData } })).toThrow(
      /incomplete/,
    );
    expect(() =>
      attestationFrom({
        id: "c",
        response: { attestationObject: "o", clientDataJSON: Buffer.from("{}").toString("base64url") },
      }),
    ).toThrow(/challenge/);
  });
});

describe.skipIf(!enabled)("dollar wallets on Solana", () => {
  if (!enabled) {
    it("needs DATABASE_URL pointing at a local database", () => {});
    return;
  }

  const database = createDatabase();
  const unit = unitOf(database);
  const config = loadConfig();
  const links: string[] = [];
  const sender: EmailSender = { sendSignInLink: async (_to, link) => void links.push(link) };
  const suffix = randomBytes(4).toString("hex");
  const now = () => START;
  const adapter = sandboxAdapters(now)[0] as ProviderAdapter;

  const balances = new Map<string, bigint>();
  const relayed: StampedRequest[] = [];
  const ownerRelays: StampedRequest[] = [];
  const created: string[] = [];
  const openings: WalletOpening[] = [];
  const googleKeys: { wallet: Wallet; oidcToken: string; publicKey: string }[] = [];
  const opened: string[] = [];
  // Paycrest's deposit address has its USDC account already, unless a test removes it.
  const accounts = new Set<string>([PAYCREST_ADDRESS]);
  let feePayer: string | null = null;
  let openFails = false;
  let relayFails = false;
  let tooOld = false;
  let chainRefuses = false;
  let noReply = false;
  const sentWires: string[] = [];
  let renewals = 0;
  let txStatus = "PENDING";
  // Off by default so the older tests keep the sponsored path; the fee-payer tests switch it on.
  let paysFees = false;
  const coSigned: { stamped: StampedRequest; unsigned: string }[] = [];
  const preparedOpen: boolean[] = [];
  const tokenAccounts = new Set<string>();
  let landed: "confirmed" | "failed" | "pending" = "pending";
  const wallets: WalletService = {
    createWallet: async (opening) => {
      const { userId } = opening;
      created.push(userId);
      openings.push(opening);
      const n = created.length;
      return {
        subOrganizationId: `org-new-${suffix}-${n}`,
        walletId: `w-${n}`,
        address: `new${suffix}${n}`.padEnd(32, "1"),
      };
    },
    addGoogleKey: async (wallet, key) => {
      if (relayFails) throw new TurnkeyError("oidc token invalid", 401);
      googleKeys.push({ wallet, ...key });
    },
    getBalance: async (wallet: Wallet) => balances.get(wallet.address) ?? 0n,
    prepareUsdcTransfer: async ({ from, openAccount }) => (
      preparedOpen.push(openAccount === true),
      {
        unsignedTransaction: "aa",
        signWiths: [from.address],
        caip2: "solana:mainnet",
        recentBlockhash: "11111111111111111111111111111111",
        lastValidBlockHeight: 100n,
      }
    ),
    sendSponsored: async (_wallet, stamped) => {
      if (relayFails) throw new TurnkeyError("policy denied", 403);
      relayed.push(stamped);
      return { sendTransactionStatusId: `status-${relayed.length}` };
    },
    sendStatus: async () => ({
      status: txStatus,
      signature: txStatus === "INCLUDED" ? "sig-1" : null,
      error: null,
    }),
    renew: async () => ({
      unsignedTransaction: `bb${++renewals}`,
      recentBlockhash: "2".repeat(32),
      lastValidBlockHeight: 900n,
    }),
    paysFees: () => paysFees,
    coSign: async (_wallet, stamped, unsigned) => {
      if (relayFails) throw new TurnkeyError("policy denied", 403);
      coSigned.push({ stamped, unsigned });
      return { signature: `cosig-${coSigned.length}`, wire: `wire-${coSigned.length}` };
    },
    broadcast: async (wire) => {
      if (tooOld) throw new SolanaError("Blockhash not found", "expired");
      if (chainRefuses) throw new SolanaError("Transaction simulation failed", "rejected");
      if (noReply) throw new SolanaError("Solana RPC answered 504", "rpc");
      sentWires.push(wire);
    },
    signatureState: async () => ({
      state: landed,
      error: landed === "failed" ? "expired before it landed" : null,
    }),
    isTokenAccount: async (address) => tokenAccounts.has(address),
    feePayerAddress: async () => feePayer,
    usdcAccountReady: async (wallet) => accounts.has(wallet.address),
    openUsdcAccount: async (wallet) => {
      if (openFails) throw new Error("rpc down");
      opened.push(wallet.address);
      return `open-${opened.length}`;
    },
    agentUserBody: (wallet, agentName, publicKey) =>
      JSON.stringify({
        type: "ACTIVITY_TYPE_CREATE_USERS_V4",
        organizationId: wallet.subOrganizationId,
        agentName,
        publicKey,
      }),
    agentPolicyBody: (wallet, agentUserId, capUnits) =>
      JSON.stringify({
        type: "ACTIVITY_TYPE_CREATE_POLICY_V3",
        organizationId: wallet.subOrganizationId,
        agentUserId,
        capUnits: capUnits.toString(),
      }),
    revokeAgentBody: (wallet, agentUserId) =>
      JSON.stringify({
        type: "ACTIVITY_TYPE_DELETE_USERS",
        organizationId: wallet.subOrganizationId,
        agentUserId,
      }),
    deviceKeyBody: async (wallet, publicKey, name) =>
      JSON.stringify({
        type: "ACTIVITY_TYPE_CREATE_API_KEYS_V2",
        organizationId: wallet.subOrganizationId,
        parameters: { apiKeys: [{ apiKeyName: name, publicKey }], userId: "root-user" },
      }),
    relayOwnerActivity: async (_wallet, stamped) => {
      ownerRelays.push(stamped);
      const type = (JSON.parse(stamped.body) as { type: string }).type;
      if (type === "ACTIVITY_TYPE_CREATE_API_KEYS_V2") return { type, apiKeyIds: ["tk-device-key"] };
      if (type === "ACTIVITY_TYPE_CREATE_USERS_V4") return { type, userId: "tk-agent-user" };
      if (type === "ACTIVITY_TYPE_CREATE_POLICY_V3") return { type, policyId: "tk-policy" };
      return { type: "ACTIVITY_TYPE_DELETE_USERS", userIds: ["tk-agent-user"] };
    },
    agentSend: async () => {
      throw new Error("not used");
    },
    treasurySend: async () => {
      throw new Error("not used");
    },
    signTreasurySend: async () => {
      throw new Error("not used");
    },
    treasuryBalance: async () => 0n,
    findTreasuryMemo: async () => null,
  };

  const onrampOrders: OnrampRequest[] = [];
  let onrampRefuses = false;
  // Most bridge tests need Paycrest to turn down the direct Solana route, so the order falls back to the hop.
  let solanaRouteDown = true;
  const delivered = new Map<string, bigint>();
  const onramp = {
    deliveredUnits: async (providerOrderId: string) => delivered.get(providerOrderId) ?? null,
    createOrder: async (request: OnrampRequest) => {
      if (solanaRouteDown && request.recipient.network === "solana")
        throw new ProviderError(
          "paycrest",
          "createOrder",
          "rejected",
          "http 400",
          400,
          "No provider available for this order",
        );
      if (onrampRefuses)
        throw new ProviderError(
          "paycrest",
          "createOrder",
          "rejected",
          "http 400",
          400,
          "Refund account name does not match",
        );
      onrampOrders.push(request);
      return {
        providerOrderId: `onramp-${suffix}-${onrampOrders.length}`,
        rate: "1376.32",
        usdUnits: 10n * DOLLAR,
        pay: {
          bankName: "GTBank",
          accountNumber: "0123456789",
          accountName: "PAYCREST",
          nairaMinor: request.nairaMinor,
          validUntil: new Date(START.getTime() + 30 * 60_000),
        },
      };
    },
  };

  const HOP = `0x${suffix.padStart(40, "0")}`;
  const hopState = { usdc: 0n, allowance: 0n, chainNonce: 0, signed: 0 };
  const approvals: bigint[] = [];
  const signedBurns: { burn: Burn; nonce: number; hash: string; raw: `0x${string}` }[] = [];
  const broadcasts: `0x${string}`[] = [];
  const receipts = new Map<string, ReceiptStatus>();
  const hop: BaseHop = {
    address: HOP,
    usdcBalance: async () => hopState.usdc,
    allowance: async () => hopState.allowance,
    approve: async (units) => {
      approvals.push(units);
      hopState.allowance = units;
    },
    nonce: async () => hopState.chainNonce,
    signBurn: async (burn, nonce) => {
      hopState.signed += 1;
      const hash = `0x${suffix}${hopState.signed.toString(16).padStart(56, "0")}` as `0x${string}`;
      const raw = `0xfeed${hopState.signed}` as const;
      signedBurns.push({ burn, nonce, hash, raw });
      return { hash, raw };
    },
    broadcast: async (raw) => void broadcasts.push(raw),
    receipt: async (hash) => receipts.get(hash) ?? "pending",
  };
  const forwards = new Map<string, { forwardState: string; mintTx: string | null }>();
  const iris: Iris = {
    fees: async () => ({
      fast: { finality: 1000, minimumFeeBps: 1.3, forwardFeeHigh: 84_596n },
      standard: { finality: 2000, minimumFeeBps: 0, forwardFeeHigh: 84_596n },
    }),
    fastAllowance: async () => 54_635_455n,
    forward: async (hash) => forwards.get(hash) ?? null,
  };
  const bridgeLog: string[] = [];
  let clockOffsetMs = 0;
  const bridgeDeps = {
    hop,
    iris,
    now: () => new Date(Date.now() + clockOffsetMs),
    log: (message: string) => void bridgeLog.push(message),
  };
  const bridge = createTopUpBridge(bridgeDeps);

  const FEE = 340_000n;
  const orders: string[] = [];
  const paycrest = {
    id: "paycrest",
    quote: async () => ({
      provider: "paycrest",
      sendUnits: 50n * DOLLAR,
      receiveMinorUnits: 6_881_600n,
      rate: "1376.32",
      fees: [],
      expiresAt: new Date(START.getTime() + 60_000),
    }),
    createOrder: async (request: { payoutId: string; quote: { sendUnits: bigint } }) => {
      const id = `order-${suffix}-${orders.length}`;
      orders.push(id);
      return {
        providerOrderId: id,
        reference: request.payoutId,
        funding: {
          kind: "deposit_address",
          chain: "solana",
          asset: "USDC",
          address: PAYCREST_ADDRESS,
          units: request.quote.sendUnits + FEE,
          validUntil: new Date(START.getTime() + 30 * 60_000),
          memo: "pc-memo",
        },
      };
    },
    parseWebhook: (webhook: { rawBody: string }) => {
      const body = JSON.parse(webhook.rawBody) as { id: string; event: string; order: OrderStatus };
      return { eventId: `${body.id}:${body.event}`, providerOrderId: body.id, order: body.order };
    },
  } as unknown as ProviderAdapter;

  const base = {
    config,
    unit,
    email: sender,
    provisioner: new MockProvisioner(config.vaultAccount),
    vault: new MockVault({ registrar: "registrar.test.near", usdc: "usdc.test.near", now: () => 0n }),
    quotes: { adapters: [adapter], routing: DEFAULT_ROUTING_CONFIG, signals: NO_SIGNALS, now },
    payouts: { config, adapters: [adapter], velocity: DEFAULT_VELOCITY, now },
    now,
  };
  const solana = createSolanaWallets({ config, wallets, unit, cashOut: paycrest, now });
  const solanaTopUps = createSolanaTopUps({ config, onramp, bridge, now });
  const agentSigners = createAgentSigners({ config, wallets });
  const GOOGLE_CLIENT = "123-web.apps.googleusercontent.com";
  const googleKey = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const googleJwk = {
    ...googleKey.publicKey.export({ format: "jwk" }),
    kid: "g1",
    alg: "RS256",
  } as JsonWebKey;
  const google = new GoogleTokenVerifier([GOOGLE_CLIENT], async () => ({ keys: [googleJwk] }));
  // A Google id token as the phone would get it, with the nonce Turnkey ties to the phone's key.
  function googleToken(email: string, publicKey?: string) {
    const segment = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const nowSeconds = Math.floor(Date.now() / 1000);
    const body = `${segment({ alg: "RS256", kid: "g1", typ: "JWT" })}.${segment({
      iss: "https://accounts.google.com",
      aud: GOOGLE_CLIENT,
      sub: `sub-${email}`,
      exp: nowSeconds + 3600,
      email,
      email_verified: true,
      ...(publicKey ? { nonce: keyNonce(publicKey) } : {}),
    })}`;
    const signature = createSign("RSA-SHA256").update(body).sign(googleKey.privateKey).toString("base64url");
    return `${body}.${signature}`;
  }
  const deviceStamp = (key: string) =>
    Buffer.from(
      JSON.stringify({ publicKey: key, scheme: "SIGNATURE_SCHEME_TK_API_P256", signature: "30" }),
    ).toString("base64url");

  const app = buildApp({
    config,
    unit,
    handlers: createHandlers({ ...base, solana, solanaTopUps, agentSigners, google }),
    webhooks: createWebhookHandler({ unit, adapters: [paycrest], dataKey: config.dataKey }),
  });
  const appWithoutFlag = buildApp({ config, unit, handlers: createHandlers(base) });

  const userIds: string[] = [];

  async function signedUp(label: string) {
    await app.inject({
      method: "POST",
      url: "/v1/auth/email-links",
      payload: { email: `sol+${label}-${suffix}@example.test` },
    });
    const token = new URL(links.at(-1) as string).searchParams.get("token") as string;
    const session = (
      await app.inject({ method: "POST", url: "/v1/auth/email-links/verify", payload: { token } })
    ).json();
    const userId = session.user.user_id as string;
    userIds.push(userId);
    return { access: session.access_token as string, userId };
  }

  async function holder(label: string, dollars: bigint) {
    const { access, userId } = await signedUp(label);
    const address = `${label}${suffix}`.padEnd(32, "1");
    const name = `${label}${suffix}`;
    await unit(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { nearAccount: `${name}.${config.nearRootAccount}`, displayName: label },
      });
      await tx.solanaWallet.create({
        data: {
          id: `sow_${label}${suffix}`,
          userId,
          subOrganizationId: `org-${label}-${suffix}`,
          walletId: "w",
          address,
          usdcAccountReady: true,
        },
      });
      await tx.passkeyCredential.create({
        data: {
          id: `pk_${label}${suffix}`,
          userId,
          credentialId: `cred-${label}-${suffix}`,
          publicKey: Buffer.from([1]),
        },
      });
    });
    balances.set(address, dollars * DOLLAR);
    accounts.add(address);
    return {
      access,
      userId,
      name,
      address,
      subOrg: `org-${label}-${suffix}`,
    };
  }

  const call = (access: string, method: "GET" | "POST" | "PUT", url: string, payload?: object) =>
    app.inject({
      method,
      url: `/v1${url}`,
      ...(payload ? { payload } : {}),
      headers: { authorization: `Bearer ${access}` },
    });

  async function savedBank(userId: string, own = true) {
    const id = `rcp_${randomBytes(4).toString("hex")}`;
    await unit((tx) =>
      tx.recipient.create({
        data: {
          id,
          userId,
          institutionCode: "058",
          accountCipher: encrypt("0123456789", config.dataKey),
          nameCipher: encrypt("Tobi A.", config.dataKey),
          lookupHash: keyedHash(`058:0123456789:${id}`, config.hashKey),
          savedAt: START,
          own,
        },
      }),
    );
    return id;
  }

  const webhook = (id: string, event: string, order: OrderStatus) =>
    app.inject({
      method: "POST",
      url: "/v1/webhooks/paycrest",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ id, event, order }),
    });

  beforeAll(async () => {
    await app.ready();
    await appWithoutFlag.ready();
  });

  afterAll(async () => {
    await unit(async (tx) => {
      await tx.solanaSend.deleteMany({ where: { userId: { in: userIds } } });
      await tx.solanaDeviceKey.deleteMany({ where: { userId: { in: userIds } } });
      await tx.solanaTopUp.deleteMany({ where: { userId: { in: userIds } } });
      await tx.kycProfile.deleteMany({ where: { userId: { in: userIds } } });
      await tx.agentSolanaSigner.deleteMany({ where: { userId: { in: userIds } } });
      await tx.agent.deleteMany({ where: { userId: { in: userIds } } });
      await tx.solanaWalletClaim.deleteMany({ where: { userId: { in: userIds } } });
      await tx.solanaCashOut.deleteMany({ where: { userId: { in: userIds } } });
      await tx.solanaWallet.deleteMany({ where: { userId: { in: userIds } } });
    });
    await app.close();
    await appWithoutFlag.close();
    await database.$disconnect();
  });

  it("has no dollar endpoints while FLIQ_SOLANA_WALLETS is off", async () => {
    const user = await holder("off", 1n);
    const reply = await appWithoutFlag.inject({
      method: "GET",
      url: "/v1/balance",
      headers: { authorization: `Bearer ${user.access}` },
    });
    expect(reply.statusCode).toBe(404);
  });

  it("shows the balance in dollars", async () => {
    const user = await holder("bal", 50n);
    const reply = await call(user.access, "GET", "/balance");
    expect(reply.statusCode).toBe(200);
    expect(reply.json()).toMatchObject({ usd: "50.00", on_the_way_usd: "0.00", home: { currency: "NGN" } });
    expect(Number(reply.json().home.rate)).toBeGreaterThan(0);
  });

  it("opens a person's USDC account inside the first send to them, and only for at least $1", async () => {
    const payer = await holder("firstpay", 50n);
    const payee = await holder("firstget", 0n);
    accounts.delete(payee.address);
    await unit((tx) =>
      tx.solanaWallet.update({ where: { userId: payee.userId }, data: { usdcAccountReady: false } }),
    );
    try {
      const without = await call(payer.access, "POST", "/sends/dollars", {
        to: { person: payee.name },
        usd: "2",
      });
      expect(without.json().error.message, "Without fliq's fee payer the account cannot be opened").toBe(
        "They cannot receive dollars yet.",
      );
      paysFees = true;
      const small = await call(payer.access, "POST", "/sends/dollars", {
        to: { person: payee.name },
        usd: "0.50",
      });
      expect(small.json().error.message).toBe(
        "They have never held dollars, so the first send must be at least $1.",
      );
      preparedOpen.length = 0;
      const draft = await call(payer.access, "POST", "/sends/dollars", {
        to: { person: payee.name },
        usd: "2",
      });
      expect(draft.statusCode).toBe(201);
      expect(preparedOpen).toEqual([true]);
    } finally {
      paysFees = false;
      accounts.add(payee.address);
    }
  });

  it("drafts a send to a person that only that user's passkey can approve, then relays only what it drafted", async () => {
    const payer = await holder("payer", 50n);
    const payee = await holder("payee", 0n);
    const draft = await call(payer.access, "POST", "/sends/dollars", {
      to: { person: payee.name },
      usd: "20",
    });
    expect(draft.statusCode).toBe(201);
    const body = draft.json();
    expect(body).toMatchObject({
      to_name: "payee",
      usd: "20.00",
      fee_usd: "0.00",
      receive: { amount: "20.00", currency: "USD" },
      cash_out_id: null,
    });
    expect(body.approval).toMatchObject({ rp_id: config.rpId, credential_ids: [`cred-payer-${suffix}`] });
    expect(JSON.parse(body.approval.body)).toMatchObject({
      type: "ACTIVITY_TYPE_SOL_SEND_TRANSACTION_V2",
      organizationId: payer.subOrg,
      parameters: { sponsor: true, signWiths: [payer.address] },
    });

    const before = relayed.length;
    const approved = await call(payer.access, "POST", `/sends/${body.send_id}/approve`, {
      stamp: "passkey-stamp",
    });
    expect(approved.json()).toEqual({ send_id: body.send_id, state: "sending" });
    expect(relayed.slice(before)).toEqual([
      { body: body.approval.body, stamp: { header: "X-Stamp-WebAuthn", value: "passkey-stamp" } },
    ]);

    const again = await call(payer.access, "POST", `/sends/${body.send_id}/approve`, {
      stamp: "passkey-stamp",
    });
    expect(again.json().state).toBe("sending");
    expect(relayed.length, "Approving twice relays once").toBe(before + 1);

    txStatus = "INCLUDED";
    try {
      const done = await call(payer.access, "GET", `/money/sends/${body.send_id}`);
      expect(done.json()).toMatchObject({ state: "confirmed", signature: "sig-1", sign: null });
    } finally {
      txStatus = "PENDING";
    }
  });

  it("refuses more than the wallet holds, and a send to no one", async () => {
    const user = await holder("poor", 5n);
    const other = await holder("rich", 0n);
    const over = await call(user.access, "POST", "/sends/dollars", { to: { person: other.name }, usd: "6" });
    expect(over.statusCode).toBe(422);
    expect(over.json().error.code).toBe("insufficient_balance");
    const nobody = await call(user.access, "POST", "/sends/dollars", {
      to: { person: `nobody${suffix}` },
      usd: "1",
    });
    expect(nobody.statusCode).toBe(404);
  });

  it("holds the daily limit at approval and relays nothing over it", async () => {
    const user = await holder("limit", 50n);
    const other = await holder("limitto", 0n);
    expect((await call(user.access, "PUT", "/me/limits", { daily_limit: "10" })).statusCode).toBe(200);
    const draft = (
      await call(user.access, "POST", "/sends/dollars", { to: { person: other.name }, usd: "11" })
    ).json();
    const before = relayed.length;
    const approved = await call(user.access, "POST", `/sends/${draft.send_id}/approve`, { stamp: "s" });
    expect(approved.statusCode).toBe(422);
    expect(approved.json().error.code).toBe("daily_limit");
    expect(relayed.length).toBe(before);
  });

  it("leaves a send Turnkey refuses waiting, so it can be approved again, and frees its hold", async () => {
    const user = await holder("denied", 50n);
    const other = await holder("deniedto", 0n);
    const draft = (
      await call(user.access, "POST", "/sends/dollars", { to: { person: other.name }, usd: "3" })
    ).json();
    relayFails = true;
    try {
      expect(
        (await call(user.access, "POST", `/sends/${draft.send_id}/approve`, { stamp: "s" })).statusCode,
      ).toBe(409);
    } finally {
      relayFails = false;
    }
    expect((await call(user.access, "GET", `/money/sends/${draft.send_id}`)).json().state).toBe("prepared");
    const hold = await unit((tx) => tx.spendHold.findUnique({ where: { ref: `solana:${draft.send_id}` } }));
    expect(hold?.released).toBe(true);
    const again = await call(user.access, "POST", `/sends/${draft.send_id}/approve`, { stamp: "s" });
    expect(again.json()).toEqual({ send_id: draft.send_id, state: "sending" });
  });

  it("lets fliq's fee payer pay the fee: the passkey signs only, fliq co-signs and follows the signature", async () => {
    const payer = await holder("feepay", 50n);
    const payee = await holder("feepayee", 0n);
    paysFees = true;
    try {
      const body = (
        await call(payer.access, "POST", "/sends/dollars", { to: { person: payee.name }, usd: "4" })
      ).json();
      expect(JSON.parse(body.approval.body)).toEqual({
        type: "ACTIVITY_TYPE_SIGN_TRANSACTION_V2",
        timestampMs: expect.any(String),
        organizationId: payer.subOrg,
        parameters: { signWith: payer.address, unsignedTransaction: "aa", type: "TRANSACTION_TYPE_SOLANA" },
      });
      const sponsoredBefore = relayed.length;
      const approved = await call(payer.access, "POST", `/sends/${body.send_id}/approve`, { stamp: "pk" });
      expect(approved.json()).toEqual({ send_id: body.send_id, state: "sending" });
      expect(relayed.length, "No Turnkey sponsored send").toBe(sponsoredBefore);
      expect(coSigned.at(-1)).toEqual({
        stamped: { body: body.approval.body, stamp: { header: "X-Stamp-WebAuthn", value: "pk" } },
        unsigned: "aa",
      });
      const sending = (await call(payer.access, "GET", `/money/sends/${body.send_id}`)).json();
      expect(sending).toMatchObject({ state: "submitted", signature: `cosig-${coSigned.length}` });
      landed = "confirmed";
      const done = (await call(payer.access, "GET", `/money/sends/${body.send_id}`)).json();
      expect(done).toMatchObject({ state: "confirmed", signature: `cosig-${coSigned.length}`, sign: null });
    } finally {
      paysFees = false;
      landed = "pending";
    }
  });

  it("opens a dollar account for a Google sign-in with the phone's key, which then signs sends", async () => {
    const email = `google-${suffix}@gmail.com`;
    const publicKey = `02${"ef".repeat(32)}`;
    const other = await holder("googleto", 0n);
    paysFees = true;
    try {
      const mismatch = await app.inject({
        method: "POST",
        url: "/v1/auth/google",
        payload: { id_token: googleToken(email, `03${"01".repeat(32)}`), public_key: publicKey },
      });
      expect(mismatch.statusCode, "A token made for another key opens nothing").toBe(400);
      expect(mismatch.json()).toMatchObject({ error: { code: "invalid_request" } });
      expect(openings.length).toBe(created.length);

      const before = openings.length;
      const signedIn = await app.inject({
        method: "POST",
        url: "/v1/auth/google",
        payload: { id_token: googleToken(email, publicKey), public_key: publicKey },
      });
      expect(signedIn.statusCode).toBe(200);
      const session = signedIn.json();
      const userId = session.user.user_id as string;
      userIds.push(userId);
      expect(openings.length).toBe(before + 1);
      expect(openings.at(-1)).toEqual({
        userId,
        apiKey: { publicKey },
        oauth: { oidcToken: expect.stringMatching(/^eyJ/) },
      });

      const wallet = await call(session.access_token, "GET", "/money/wallet");
      expect(wallet.statusCode, "The dollar account exists right after sign-in").toBe(200);
      const row = await unit((tx) => tx.solanaWallet.findUnique({ where: { userId } }));
      expect(row?.subOrganizationId).toBe(`org-new-${suffix}-${created.length}`);
      const claim = await unit((tx) => tx.solanaWalletClaim.findFirst({ where: { userId } }));
      expect(claim?.attachedAt).not.toBeNull();
      const keys = await unit((tx) => tx.solanaDeviceKey.findMany({ where: { userId } }));
      expect(keys).toHaveLength(1);
      expect(keys[0]).toMatchObject({ publicKey, state: "active", pendingBody: null });

      balances.set(row!.address, 50n * DOLLAR);
      accounts.add(row!.address);
      const draft = (
        await call(session.access_token, "POST", "/sends/dollars", { to: { person: other.name }, usd: "2" })
      ).json();
      expect(draft.approval.credential_ids).toEqual([]);
      const sent = await call(session.access_token, "POST", `/sends/${draft.send_id}/approve`, {
        device_stamp: deviceStamp(publicKey),
      });
      expect(sent.json()).toEqual({ send_id: draft.send_id, state: "sending" });
      expect(coSigned.at(-1)?.stamped).toEqual({
        body: draft.approval.body,
        stamp: { header: "X-Stamp", value: deviceStamp(publicKey) },
      });

      const again = await app.inject({
        method: "POST",
        url: "/v1/auth/google",
        payload: { id_token: googleToken(email, publicKey), public_key: publicKey },
      });
      expect(again.statusCode).toBe(200);
      expect(again.json().user.user_id).toBe(userId);
      expect(openings.length, "A known key asks Turnkey for nothing").toBe(before + 1);
      expect(googleKeys).toHaveLength(0);

      const newPhone = `03${"12".repeat(32)}`;
      const moved = await app.inject({
        method: "POST",
        url: "/v1/auth/google",
        payload: { id_token: googleToken(email, newPhone), public_key: newPhone },
      });
      expect(moved.statusCode).toBe(200);
      expect(googleKeys).toEqual([
        {
          wallet: {
            subOrganizationId: row!.subOrganizationId,
            walletId: row!.walletId,
            address: row!.address,
          },
          oidcToken: expect.stringMatching(/^eyJ/),
          publicKey: newPhone,
        },
      ]);
      expect(openings.length).toBe(before + 1);
      const moving = await call(session.access_token, "POST", "/sends/dollars", {
        to: { person: other.name },
        usd: "1",
      });
      const fromNewPhone = await call(
        session.access_token,
        "POST",
        `/sends/${moving.json().send_id}/approve`,
        {
          device_stamp: deviceStamp(newPhone),
        },
      );
      expect(fromNewPhone.statusCode).toBe(200);

      relayFails = true;
      const refused = await app.inject({
        method: "POST",
        url: "/v1/auth/google",
        payload: { id_token: googleToken(email, `02${"77".repeat(32)}`), public_key: `02${"77".repeat(32)}` },
      });
      expect(refused.statusCode, "A key Turnkey refuses is not recorded").toBe(503);
      expect(await unit((tx) => tx.solanaDeviceKey.count({ where: { userId } }))).toBe(2);
    } finally {
      paysFees = false;
      relayFails = false;
    }
  });

  it("signs a Google user in without a wallet when the phone sends no key, as before", async () => {
    const email = `google-nokey-${suffix}@gmail.com`;
    const before = openings.length;
    const signedIn = await app.inject({
      method: "POST",
      url: "/v1/auth/google",
      payload: { id_token: googleToken(email) },
    });
    expect(signedIn.statusCode).toBe(200);
    const session = signedIn.json();
    userIds.push(session.user.user_id);
    expect(openings.length).toBe(before);
    expect((await call(session.access_token, "GET", "/money/wallet")).statusCode).toBe(404);
  });

  it("adds no Google key to a passkey's wallet", async () => {
    const user = await holder("pkgoogle", 0n);
    const email = `pkgoogle-${suffix}@gmail.com`;
    await unit((tx) => tx.user.update({ where: { id: user.userId }, data: { email } }));
    const publicKey = `02${"99".repeat(32)}`;
    const signedIn = await app.inject({
      method: "POST",
      url: "/v1/auth/google",
      payload: { id_token: googleToken(email, publicKey), public_key: publicKey },
    });
    expect(signedIn.statusCode).toBe(200);
    expect(signedIn.json().user.user_id).toBe(user.userId);
    expect(googleKeys.some((key) => key.publicKey === publicKey)).toBe(false);
    expect(await unit((tx) => tx.solanaDeviceKey.count({ where: { userId: user.userId } }))).toBe(0);
  });

  it("adds this iPhone's key with one passkey approval, then sends with Face ID alone", async () => {
    const user = await holder("device", 50n);
    const other = await holder("deviceto", 0n);
    const publicKey = `02${"ab".repeat(32)}`;
    const deviceStamp = (key: string) =>
      Buffer.from(
        JSON.stringify({ publicKey: key, scheme: "SIGNATURE_SCHEME_TK_API_P256", signature: "30" }),
      ).toString("base64url");
    paysFees = true;
    try {
      expect((await call(user.access, "POST", "/money/device-keys", { public_key: "nope" })).statusCode).toBe(
        400,
      );
      const started = (
        await call(user.access, "POST", "/money/device-keys", { public_key: publicKey })
      ).json();
      expect(started).toMatchObject({ state: "pending", approval: { rp_id: config.rpId } });
      expect(JSON.parse(started.approval.body)).toMatchObject({
        type: "ACTIVITY_TYPE_CREATE_API_KEYS_V2",
        organizationId: user.subOrg,
        parameters: { apiKeys: [{ publicKey }] },
      });
      const again = (await call(user.access, "POST", "/money/device-keys", { public_key: publicKey })).json();
      expect(again.device_key_id, "Asking twice reuses the request").toBe(started.device_key_id);

      const draft = (
        await call(user.access, "POST", "/sends/dollars", { to: { person: other.name }, usd: "2" })
      ).json();
      const early = await call(user.access, "POST", `/sends/${draft.send_id}/approve`, {
        device_stamp: deviceStamp(publicKey),
      });
      expect(early.statusCode, "A key the passkey has not approved cannot send").toBe(409);

      const active = (
        await call(user.access, "POST", `/money/device-keys/${started.device_key_id}/approve`, {
          stamp: "pk",
        })
      ).json();
      expect(active).toEqual({ device_key_id: started.device_key_id, state: "active", approval: null });
      expect(ownerRelays.at(-1)).toEqual({
        body: started.approval.body,
        stamp: { header: "X-Stamp-WebAuthn", value: "pk" },
      });

      const stranger = await call(user.access, "POST", `/sends/${draft.send_id}/approve`, {
        device_stamp: deviceStamp(`03${"cd".repeat(32)}`),
      });
      expect(stranger.statusCode, "Another phone's key cannot send").toBe(409);

      const sent = await call(user.access, "POST", `/sends/${draft.send_id}/approve`, {
        device_stamp: deviceStamp(publicKey),
      });
      expect(sent.json()).toEqual({ send_id: draft.send_id, state: "sending" });
      expect(coSigned.at(-1)?.stamped).toEqual({
        body: draft.approval.body,
        stamp: { header: "X-Stamp", value: deviceStamp(publicKey) },
      });
    } finally {
      paysFees = false;
    }
  });

  it("frees the hold of a co-signed send that never landed", async () => {
    const user = await holder("expire", 50n);
    const other = await holder("expireto", 0n);
    paysFees = true;
    try {
      const body = (
        await call(user.access, "POST", "/sends/dollars", { to: { person: other.name }, usd: "2" })
      ).json();
      await call(user.access, "POST", `/sends/${body.send_id}/approve`, { stamp: "pk" });
      landed = "failed";
      const failed = (await call(user.access, "GET", `/money/sends/${body.send_id}`)).json();
      expect(failed).toMatchObject({ state: "failed" });
      const hold = await unit((tx) => tx.spendHold.findUnique({ where: { ref: `solana:${body.send_id}` } }));
      expect(hold?.released).toBe(true);
    } finally {
      paysFees = false;
      landed = "pending";
    }
  });

  it("never sends one approval twice, and keeps a send whose reply was lost as sending", async () => {
    const user = await holder("once", 50n);
    const other = await holder("onceto", 0n);
    paysFees = true;
    try {
      const draft = (
        await call(user.access, "POST", "/sends/dollars", { to: { person: other.name }, usd: "5" })
      ).json();
      const signedBefore = coSigned.length;
      const sentBefore = sentWires.length;
      const both = await Promise.all([
        call(user.access, "POST", `/sends/${draft.send_id}/approve`, { stamp: "pk" }),
        call(user.access, "POST", `/sends/${draft.send_id}/approve`, { stamp: "pk" }),
      ]);
      expect(both.map((reply) => reply.statusCode)).toEqual([200, 200]);
      expect(coSigned.length - signedBefore, "Signed once").toBe(1);
      expect(sentWires.length - sentBefore, "Sent once").toBe(1);

      const lost = (
        await call(user.access, "POST", "/sends/dollars", { to: { person: other.name }, usd: "6" })
      ).json();
      noReply = true;
      const reply = await call(user.access, "POST", `/sends/${lost.send_id}/approve`, { stamp: "pk" });
      noReply = false;
      expect(reply.json(), "It may have gone out, so it is not called failed").toEqual({
        send_id: lost.send_id,
        state: "sending",
      });
      const row = await unit((tx) => tx.solanaSend.findUniqueOrThrow({ where: { id: lost.send_id } }));
      expect(row.state).toBe("submitted");
      expect(row.signature, "Its signature was stored before sending").toBe(`cosig-${coSigned.length}`);
      const held = await unit((tx) => tx.spendHold.findUnique({ where: { ref: `solana:${lost.send_id}` } }));
      expect(held?.released, "Its dollars stay held").toBe(false);
      expect((await call(user.access, "POST", `/sends/${lost.send_id}/renew`)).statusCode).toBe(409);
      const retried = await call(user.access, "POST", `/sends/${lost.send_id}/approve`, { stamp: "pk" });
      expect(retried.json().state).toBe("sending");
      expect(coSigned.length - signedBefore, "A retry signs nothing new").toBe(2);
    } finally {
      paysFees = false;
      noReply = false;
    }
  });

  it("fails a send the network refused before it ran", async () => {
    const user = await holder("refused", 50n);
    const other = await holder("refusedto", 0n);
    paysFees = true;
    try {
      const draft = (
        await call(user.access, "POST", "/sends/dollars", { to: { person: other.name }, usd: "2" })
      ).json();
      chainRefuses = true;
      const reply = await call(user.access, "POST", `/sends/${draft.send_id}/approve`, { stamp: "pk" });
      chainRefuses = false;
      expect(reply.statusCode).toBe(503);
      expect((await call(user.access, "GET", `/money/sends/${draft.send_id}`)).json().state).toBe("failed");
      const hold = await unit((tx) => tx.spendHold.findUnique({ where: { ref: `solana:${draft.send_id}` } }));
      expect(hold?.released).toBe(true);
    } finally {
      paysFees = false;
      chainRefuses = false;
    }
  });

  it("renews a send that waited too long, changing only the request to stamp", async () => {
    const user = await holder("renew", 50n);
    const other = await holder("renewto", 0n);
    const stranger = await holder("renewno", 0n);
    paysFees = true;
    try {
      const draft = (
        await call(user.access, "POST", "/sends/dollars", { to: { person: other.name }, usd: "7" })
      ).json();
      tooOld = true;
      const late = await call(user.access, "POST", `/sends/${draft.send_id}/approve`, { stamp: "pk" });
      expect(late.statusCode).toBe(410);
      expect(late.json().error.code).toBe("send_expired");
      tooOld = false;
      const hold = await unit((tx) => tx.spendHold.findUnique({ where: { ref: `solana:${draft.send_id}` } }));
      expect(hold?.released, "Nothing moved, so nothing counts against the limit").toBe(true);

      expect((await call(stranger.access, "POST", `/sends/${draft.send_id}/renew`)).statusCode).toBe(404);
      const renewed = await call(user.access, "POST", `/sends/${draft.send_id}/renew`);
      expect(renewed.statusCode).toBe(200);
      const before = JSON.parse(draft.approval.body);
      const after = JSON.parse(renewed.json().approval.body);
      expect(after.parameters).toEqual({ ...before.parameters, unsignedTransaction: `bb${renewals}` });

      const sent = await call(user.access, "POST", `/sends/${draft.send_id}/approve`, { stamp: "pk" });
      expect(sent.json()).toEqual({ send_id: draft.send_id, state: "sending" });
      expect(coSigned.at(-1)?.unsigned).toBe(`bb${renewals}`);
      const held = await unit((tx) => tx.spendHold.findUnique({ where: { ref: `solana:${draft.send_id}` } }));
      expect(held?.released, "The second try counts against the limit").toBe(false);
      expect((await call(user.access, "POST", `/sends/${draft.send_id}/renew`)).statusCode).toBe(409);
    } finally {
      paysFees = false;
      tooOld = false;
    }
  });

  it("sends to any Solana wallet, opening its USDC account when it never held dollars", async () => {
    const user = await holder("toaddr", 50n);
    const ready = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
    const fresh = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
    const splHolding = "Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr";
    accounts.add(ready);
    tokenAccounts.add(splHolding);
    const draft = (to: string, usd: string) =>
      call(user.access, "POST", "/sends/dollars", { to: { address: to }, usd });

    const bad = await draft("0x1234", "2");
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.message).toMatch(/not a Solana wallet address/);
    expect((await draft(user.address, "2")).json().error.message).toMatch(/your own wallet/);
    expect((await draft(splHolding, "2")).json().error.message).toMatch(/token account/);
    expect(
      (await draft(fresh, "2")).json().error.message,
      "Without a fee payer no account can be opened",
    ).toMatch(/cannot receive/);

    paysFees = true;
    try {
      const toReady = await draft(ready, "3");
      expect(toReady.statusCode).toBe(201);
      expect(toReady.json()).toMatchObject({ to_name: "7xKX…gAsU", usd: "3.00", fee_usd: "0.00" });
      expect(preparedOpen.at(-1)).toBe(false);

      expect((await draft(fresh, "0.50")).json().error.message).toMatch(/at least \$1/);
      const toFresh = await draft(fresh, "1");
      expect(toFresh.statusCode).toBe(201);
      expect(
        preparedOpen.at(-1),
        "The fee payer opens the new wallet's account in the same transaction",
      ).toBe(true);
      const sent = await call(user.access, "POST", `/sends/${toFresh.json().send_id}/approve`, {
        stamp: "pk",
      });
      expect(sent.json().state).toBe("sending");
      const view = (await call(user.access, "GET", `/money/sends/${toFresh.json().send_id}`)).json();
      expect(view).toMatchObject({ kind: "send", to: fresh, amount: "1.00" });
    } finally {
      paysFees = false;
    }
  });

  it("sends to a wallet on another network through a NEAR Intents deposit address on Solana", async () => {
    const user = await holder("across", 50n);
    const deposit = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
    accounts.add(deposit);
    const asked: unknown[] = [];
    const saved: string[] = [];
    const across = createSolanaWallets({
      config,
      wallets,
      unit,
      now,
      crossings: {
        quote: async (_unit, _userId, input, from) => {
          asked.push({ input, from });
          return {
            account: from?.solanaAddress ?? "",
            network: { chain: "base", name: "Base", token: "usdc" },
            address: input.address,
            units: 5_000_000n,
            receives: 4_990_000n,
            minReceives: 4_980_000n,
            swap: { depositAddress: deposit, depositMemo: undefined },
            at: now(),
          } as never;
        },
        save: async () => {
          saved.push("snd_across");
          return { send_id: "snd_across" } as never;
        },
      },
    });
    const evm = "0x1111111111111111111111111111111111111111";
    const draft = await across.draft(unit, user.userId, { to: { address: evm, chain: "base" }, usd: "5" });
    expect(asked).toEqual([
      { input: { chain: "base", address: evm, amount: "5.00" }, from: { solanaAddress: user.address } },
    ]);
    expect(draft).toMatchObject({
      crossing_id: "snd_across",
      to_name: "0x1111…1111",
      usd: "5.00",
      fee_usd: "0.01",
      receive: { amount: "4.99", currency: "USDC" },
    });
    const send = await unit((tx) => tx.solanaSend.findUniqueOrThrow({ where: { id: draft.send_id } }));
    expect(send.toAddress, "The USDC goes to the swap's deposit address").toBe(deposit);
    expect(saved).toEqual(["snd_across"]);
    await expect(
      across.draft(unit, user.userId, { to: { address: evm, chain: "base" }, usd: "500" }),
      "The balance is checked before a swap is asked for",
    ).rejects.toThrow(/You have/);
    expect(asked).toHaveLength(1);
  });

  it("opens the USDC account of Paycrest's new deposit address only inside the send the user signs", async () => {
    const user = await holder("cashacct", 60n);
    const recipientId = await savedBank(user.userId);
    accounts.delete(PAYCREST_ADDRESS);
    const openUsdcAccount = wallets.openUsdcAccount;
    const openedFor: string[] = [];
    wallets.openUsdcAccount = async (wallet) => {
      openedFor.push(wallet.address);
      accounts.add(wallet.address);
      return "open-deposit";
    };
    paysFees = true;
    preparedOpen.length = 0;
    try {
      const draft = await call(user.access, "POST", "/sends/dollars", {
        to: { recipient_id: recipientId },
        usd: "50",
      });
      expect(draft.statusCode).toBe(201);
      expect(openedFor, "A draft alone must cost fliq's fee payer nothing").toEqual([]);
      expect(preparedOpen).toEqual([true]);
    } finally {
      paysFees = false;
      wallets.openUsdcAccount = openUsdcAccount;
      accounts.add(PAYCREST_ADDRESS);
    }
  });

  it("cashes out to a saved bank through Paycrest and settles on validated", async () => {
    const user = await holder("cash", 60n);
    const recipientId = await savedBank(user.userId);
    const draft = await call(user.access, "POST", "/sends/dollars", {
      to: { recipient_id: recipientId },
      usd: "50",
    });
    expect(draft.statusCode).toBe(201);
    const body = draft.json();
    expect(body).toMatchObject({
      to_name: "Tobi A.",
      usd: "50.00",
      fee_usd: "0.34",
      receive: { amount: "68816.00", currency: "NGN" },
    });

    const send = await unit((tx) => tx.solanaSend.findUniqueOrThrow({ where: { id: body.send_id } }));
    expect(send).toMatchObject({
      kind: "cash_out",
      toAddress: PAYCREST_ADDRESS,
      units: 50n * DOLLAR + FEE,
      memo: "pc-memo",
    });
    const cashOutId = send.cashOutId as string;
    expect(body.cash_out_id).toBe(cashOutId);

    expect(
      (await call(user.access, "POST", `/sends/${body.send_id}/approve`, { stamp: "s" })).json().state,
    ).toBe("sending");
    expect((await call(user.access, "GET", `/money/cash-outs/${cashOutId}`)).json().state).toBe("funding");

    const orderId = orders.at(-1) as string;
    expect(
      (await webhook(orderId, "payment_order.deposited", { status: "deposit_received" })).json().outcome,
    ).toBe("advanced");
    expect(
      (await webhook(orderId, "payment_order.validated", { status: "paid", fiatReference: "NIP-1" })).json()
        .outcome,
    ).toBe("advanced");
    expect(
      (await webhook(orderId, "payment_order.validated", { status: "paid", fiatReference: "NIP-1" })).json()
        .outcome,
    ).toBe("duplicate");
    expect(
      (await webhook(orderId, "payment_order.pending", { status: "processing" })).json().outcome,
      "A late event never moves it back",
    ).toBe("ignored");

    expect((await call(user.access, "GET", `/money/cash-outs/${cashOutId}`)).json()).toMatchObject({
      state: "settled",
      amount: "50.00",
      total: "50.34",
      fiat_reference: "NIP-1",
    });
  });

  it("settles a cash-out by asking Paycrest when its webhook never arrives", async () => {
    const user = await holder("cashpoll", 60n);
    const recipientId = await savedBank(user.userId);
    const body = (
      await call(user.access, "POST", "/sends/dollars", { to: { recipient_id: recipientId }, usd: "50" })
    ).json();
    await call(user.access, "POST", `/sends/${body.send_id}/approve`, { stamp: "s" });
    const cashOutId = body.cash_out_id as string;
    const orderId = orders.at(-1) as string;
    let paycrestSays: OrderStatus = { status: "processing" };
    const readOrder = async (providerOrderId: string) =>
      providerOrderId === orderId ? { providerOrderId, ...paycrestSays } : null;

    await solana.pollCashOuts(unit, readOrder);
    const polled = (await call(user.access, "GET", `/money/cash-outs/${cashOutId}`)).json();
    expect(polled.state, JSON.stringify({ body, polled })).toBe("paying_out");
    paycrestSays = { status: "paid", fiatReference: "NIP-POLL" };
    await solana.pollCashOuts(unit, readOrder);
    expect((await call(user.access, "GET", `/money/cash-outs/${cashOutId}`)).json()).toMatchObject({
      state: "settled",
      fiat_reference: "NIP-POLL",
    });
    expect(await solana.pollCashOuts(unit, readOrder), "a settled cash-out is not asked about again").toBe(0);
  });

  it("refuses a cash-out whose provider asks for far more than was asked", async () => {
    const user = await holder("greedy", 100n);
    const recipientId = await savedBank(user.userId);
    const original = paycrest.createOrder;
    paycrest.createOrder = async (request) => {
      const order = await original(request);
      return { ...order, funding: { ...order.funding, units: 60n * DOLLAR } };
    };
    try {
      const reply = await call(user.access, "POST", "/sends/dollars", {
        to: { recipient_id: recipientId },
        usd: "50",
      });
      expect(reply.statusCode).toBe(502);
    } finally {
      paycrest.createOrder = original;
    }
  });

  it("names the most a payout partner takes when a cash-out is too big for every partner", async () => {
    const user = await holder("capped", 100n);
    const recipientId = await savedBank(user.userId);
    const original = paycrest.quote;
    const cap = 37n * DOLLAR + 500_000n;
    paycrest.quote = async (request: QuoteRequest) => {
      if (request.amount.side === "send" && request.amount.units > cap)
        throw new ProviderError("paycrest", "quote", "not_supported", "no provider for this swap");
      return original(request);
    };
    try {
      const reply = await call(user.access, "POST", "/sends/dollars", {
        to: { recipient_id: recipientId },
        usd: "80",
      });
      expect(reply.statusCode).toBe(422);
      expect(reply.json().error).toEqual({
        code: "no_route",
        message: "The most a payout partner takes to NGN right now is $37.",
        max_amount: (37n * DOLLAR).toString(),
      });
    } finally {
      paycrest.quote = original;
    }
  });

  it("keeps a Turnkey wallet whose signup failed and gives it to the same user on retry", async () => {
    const { userId } = await signedUp("orphan");
    const credential = {
      id: `cred-orphan-${suffix}`,
      response: {
        attestationObject: "o",
        clientDataJSON: Buffer.from(JSON.stringify({ type: "webauthn.create", challenge: "Y2g" })).toString(
          "base64url",
        ),
      },
    };
    const before = created.length;
    await expect(
      unit(async (tx) => {
        await solana.provision(tx, userId, credential);
        throw new Error("the signup's database step fails");
      }),
    ).rejects.toThrow(/database step/);
    expect(await unit((tx) => tx.solanaWallet.findUnique({ where: { userId } }))).toBeNull();
    const claim = await unit((tx) => tx.solanaWalletClaim.findFirstOrThrow({ where: { userId } }));
    expect(claim.attachedAt).toBeNull();

    const wallet = await unit((tx) => solana.provision(tx, userId, credential));
    expect(created.length, "Turnkey is asked once").toBe(before + 1);
    expect(wallet.address).toBe(claim.address);
    expect(
      (await unit((tx) => tx.solanaWalletClaim.findUniqueOrThrow({ where: { id: claim.id } }))).attachedAt,
    ).not.toBeNull();
  });

  it("opens a wallet's USDC account only once money is coming, never at signup, and marks it once it exists", async () => {
    const { userId } = await signedUp("sweep");
    const address = `sweep${suffix}`.padEnd(32, "1");
    await unit((tx) =>
      tx.solanaWallet.create({
        data: {
          id: `sow_sweep${suffix}`,
          userId,
          subOrganizationId: `org-sweep-${suffix}`,
          walletId: "w",
          address,
        },
      }),
    );
    expect((await solana.sweep(unit)).opened, "Without a fee payer nothing is sent").toBe(0);

    feePayer = "Payer11111111111111111111111111";
    try {
      await solana.sweep(unit);
      expect(opened, "A wallet that never asked to receive costs fliq nothing").not.toContain(address);

      openFails = true;
      await solana.ensureReceiving(unit, userId);
      openFails = false;
      expect(opened).not.toContain(address);
      await solana.sweep(unit);
      expect(opened, "A failed try waits before the next").not.toContain(address);

      await unit((tx) =>
        tx.solanaWallet.update({ where: { userId }, data: { usdcAccountTried: new Date(0) } }),
      );
      await solana.sweep(unit);
      expect(opened.filter((item) => item === address)).toHaveLength(1);
      const sent = await unit((tx) => tx.solanaWallet.findUniqueOrThrow({ where: { userId } }));
      expect(sent).toMatchObject({ usdcAccountReady: false, usdcAccountTx: `open-${opened.length}` });

      accounts.add(address);
      await solana.sweep(unit);
      expect(
        (await unit((tx) => tx.solanaWallet.findUniqueOrThrow({ where: { userId } }))).usdcAccountReady,
      ).toBe(true);
      await solana.ensureReceiving(unit, userId);
      expect(
        opened.filter((item) => item === address),
        "An open account is never paid for again",
      ).toHaveLength(1);
    } finally {
      feePayer = null;
      openFails = false;
    }
  });

  async function bridgeable(label: string) {
    const user = await holder(label, 0n);
    const address = getBase58Decoder().decode(randomBytes(32));
    await unit((tx) => tx.solanaWallet.update({ where: { userId: user.userId }, data: { address } }));
    return { ...user, address };
  }

  async function paidToHop(access: string) {
    const topUp = (await call(access, "POST", "/topups/bank", { naira: "13763.20" })).json();
    const orderId = `onramp-${suffix}-${onrampOrders.length}`;
    await webhook(orderId, "payment_order.deposited", { status: "deposit_received" });
    expect((await webhook(orderId, "payment_order.settled", { status: "paid" })).json().outcome).toBe(
      "advanced",
    );
    return { topUp, orderId };
  }

  const stored = (topUpId: string) =>
    unit((tx) => tx.solanaTopUp.findUniqueOrThrow({ where: { id: topUpId } }));

  it("tops up from a bank: KYC once, refund to the user's own account, capped at 5,000,000 naira", async () => {
    const user = await bridgeable("topup");
    const noKyc = await call(user.access, "POST", "/topups/bank", { naira: "13763.20" });
    expect(noKyc.json().error.code).toBe("kyc_required");

    const kyc = { full_name: "Tobi Adebayo", birth_date: "1990-01-01", bvn: "12345678901" };
    const noRefund = await call(user.access, "POST", "/topups/bank", { naira: "13763.20", kyc });
    expect(noRefund.json().error.code).toBe("refund_account_required");

    await savedBank(user.userId);
    const under = await call(user.access, "POST", "/topups/bank", { naira: "1999.99" });
    expect(under.statusCode, "under the ₦2,000 floor").toBe(400);
    const over = await call(user.access, "POST", "/topups/bank", { naira: "5000000.01" });
    expect(over.statusCode).toBe(400);
    expect(over.json().error.message).toBe("The most you can add at once is ₦5,000,000.");

    const reply = await call(user.access, "POST", "/topups/bank", { naira: "13763.20" });
    expect(reply.statusCode, "KYC given once is kept").toBe(201);
    const topUp = reply.json();
    // 10 USDC to the hop, less at most 0.0016 CCTP and 0.0846 forwarding, rounded down to the cent.
    expect(topUp).toMatchObject({
      naira: "13763.20",
      usd: "9.91",
      bank_name: "GTBank",
      account_number: "0123456789",
      account_name: "PAYCREST",
    });
    expect(onrampOrders.at(-1)).toMatchObject({
      reference: topUp.topup_id,
      nairaMinor: 1_376_320n,
      recipient: { address: HOP, network: "base" },
      refundAccount: { institutionCode: "GTBINGLA", accountNumber: "0123456789", accountName: "Tobi A." },
      kyc: {
        fullName: "Tobi Adebayo",
        birthDate: "1990-01-01",
        idDocument: { type: "BVN", number: "12345678901" },
      },
    });
    const kycRow = await unit((tx) => tx.kycProfile.findUniqueOrThrow({ where: { userId: user.userId } }));
    expect(Buffer.from(kycRow.idNumberCipher).toString("utf8")).not.toContain("12345678901");

    const orderId = `onramp-${suffix}-${onrampOrders.length}`;
    expect(
      (await webhook(orderId, "payment_order.deposited", { status: "deposit_received" })).json().outcome,
    ).toBe("advanced");
    expect((await call(user.access, "GET", "/balance")).json().on_the_way_usd).toBe("9.91");
    const activity = (await call(user.access, "GET", "/activity")).json().items;
    expect(activity).toContainEqual(
      expect.objectContaining({
        kind: "deposit",
        status: "pending",
        usd: "9.91",
        local: { amount: "13763.20", currency: "NGN" },
      }),
    );

    expect((await webhook(orderId, "payment_order.settled", { status: "paid" })).json().outcome).toBe(
      "advanced",
    );
    expect(
      (await call(user.access, "GET", `/topups/${topUp.topup_id}`)).json().state,
      "the user sees the dollars on their way while fliq bridges them",
    ).toBe("paid_in");
    expect((await stored(topUp.topup_id)).state).toBe("bridging");
    expect((await call(user.access, "GET", "/balance")).json().on_the_way_usd).toBe("9.91");

    onrampRefuses = true;
    try {
      const refused = await call(user.access, "POST", "/topups/bank", { naira: "2000" });
      expect(refused.statusCode).toBe(422);
      expect(refused.json().error).toEqual({
        code: "provider_rejected",
        message: "Paycrest refused this top-up: Refund account name does not match",
      });
    } finally {
      onrampRefuses = false;
    }
  });

  it("refuses a top-up into a wallet that cannot receive yet", async () => {
    const user = await holder("noacct", 0n);
    await savedBank(user.userId);
    await unit((tx) =>
      tx.solanaWallet.update({ where: { userId: user.userId }, data: { usdcAccountReady: false } }),
    );
    accounts.delete(user.address);
    try {
      const reply = await call(user.access, "POST", "/topups/bank", {
        naira: "2000",
        kyc: { full_name: "Tobi Adebayo", birth_date: "1990-01-01", nin: "12345678901" },
      });
      expect(reply.json().error.code).toBe("cannot_receive_yet");
    } finally {
      accounts.add(user.address);
    }
  });

  it("opens the wallet's USDC account when a top-up starts, and checks the chain before refusing", async () => {
    const user = await holder("lateacct", 0n);
    await savedBank(user.userId);
    await unit((tx) =>
      tx.solanaWallet.update({ where: { userId: user.userId }, data: { usdcAccountReady: false } }),
    );
    const reply = await call(user.access, "POST", "/topups/bank", {
      naira: "2000",
      kyc: { full_name: "Tobi Adebayo", birth_date: "1990-01-01", nin: "12345678901" },
    });
    expect(reply.statusCode, "A stale flag must not refuse a wallet Solana shows as open").toBe(201);
    expect(
      (await unit((tx) => tx.solanaWallet.findUniqueOrThrow({ where: { userId: user.userId } })))
        .usdcAccountReady,
    ).toBe(true);
  });

  it("bridges a top-up Paycrest paid to the Base hop: one burn to the user's USDC account, then delivered", async () => {
    const user = await bridgeable("bridge");
    await savedBank(user.userId);
    await call(user.access, "PUT", "/kyc", {
      full_name: "Tobi Adebayo",
      birth_date: "1990-01-01",
      bvn: "12345678901",
    });
    hopState.usdc = 1_000n * DOLLAR;
    hopState.allowance = 0n;
    const tokenAccount = await usdcAccountOf(user.address);
    const mine = () => signedBurns.filter((signed) => signed.burn.tokenAccount === tokenAccount);
    const { topUp, orderId } = await paidToHop(user.access);
    expect((await webhook(orderId, "payment_order.settled", { status: "paid" })).json().outcome).toBe(
      "duplicate",
    );

    await Promise.all([bridge.advance(unit), bridge.advance(unit)]);
    expect(mine(), "two sweeps at once burn once").toHaveLength(1);
    const burn = mine()[0]!;
    expect(burn.burn).toEqual({
      amount: 10n * DOLLAR,
      tokenAccount,
      maxFee: 1_560n + 84_596n,
      finality: 1000,
    });
    expect(approvals.at(-1), "the hop approves TokenMessengerV2 once, for many top-ups").toBe(
      100_000n * DOLLAR,
    );
    const row = await stored(topUp.topup_id);
    expect(broadcasts.filter((raw) => raw === row.bridgeRawTx)).toHaveLength(1);
    expect(row).toMatchObject({
      state: "bridging",
      bridgeTxHash: burn.hash,
      bridgeHop: HOP,
      bridgeMaxFee: 86_156n,
    });

    expect(
      (await webhook(orderId, "payment_order.validated", { status: "paid" })).json().outcome,
      "another paid event changes nothing",
    ).toBe("ignored");
    await bridge.advance(unit);
    expect(mine(), "an unmined burn is sent again, never signed again").toHaveLength(1);
    expect(broadcasts.filter((raw) => raw === row.bridgeRawTx)).toHaveLength(2);

    receipts.set(burn.hash, "success");
    forwards.set(burn.hash, { forwardState: "PENDING", mintTx: null });
    await bridge.advance(unit);
    expect((await stored(topUp.topup_id)).state).toBe("bridging");
    expect((await stored(topUp.topup_id)).bridgeBurnedAt).not.toBeNull();

    forwards.set(burn.hash, { forwardState: "COMPLETE", mintTx: "5mintSig" });
    await bridge.advance(unit);
    expect(await stored(topUp.topup_id)).toMatchObject({ state: "delivered", mintSignature: "5mintSig" });
    expect((await call(user.access, "GET", `/topups/${topUp.topup_id}`)).json().state).toBe("delivered");
    expect((await call(user.access, "GET", "/balance")).json().on_the_way_usd).toBe("0.00");
    expect(mine()).toHaveLength(1);
  });

  it("raises a forward that is still not minted after 30 minutes once, and keeps following it", async () => {
    const user = await bridgeable("slowfwd");
    await savedBank(user.userId);
    await call(user.access, "PUT", "/kyc", {
      full_name: "Tobi Adebayo",
      birth_date: "1990-01-01",
      bvn: "12345678901",
    });
    hopState.usdc = 1_000n * DOLLAR;
    const tokenAccount = await usdcAccountOf(user.address);
    const { topUp } = await paidToHop(user.access);
    await bridge.advance(unit);
    const burn = signedBurns.filter((signed) => signed.burn.tokenAccount === tokenAccount)[0]!;
    receipts.set(burn.hash, "success");
    forwards.set(burn.hash, { forwardState: "PENDING", mintTx: null });
    await bridge.advance(unit);

    clockOffsetMs = 31 * 60_000;
    try {
      await bridge.advance(unit);
      await bridge.advance(unit);
    } finally {
      clockOffsetMs = 0;
    }
    expect(await stored(topUp.topup_id)).toMatchObject({ state: "bridging", bridgeError: "forward_slow" });
    expect(bridgeLog.filter((line) => line.includes(`${topUp.topup_id} forward_slow`))).toHaveLength(1);

    forwards.set(burn.hash, { forwardState: "COMPLETE", mintTx: "5lateSig" });
    await bridge.advance(unit);
    expect(await stored(topUp.topup_id)).toMatchObject({ state: "delivered", mintSignature: "5lateSig" });
  });

  it("finds a paid top-up by asking Paycrest when its webhook never arrives, then bridges it", async () => {
    const user = await bridgeable("poll");
    await savedBank(user.userId);
    await call(user.access, "PUT", "/kyc", {
      full_name: "Tobi Adebayo",
      birth_date: "1990-01-01",
      bvn: "12345678901",
    });
    hopState.usdc = 1_000n * DOLLAR;
    const topUp = (await call(user.access, "POST", "/topups/bank", { naira: "13763.20" })).json();
    const orderId = `onramp-${suffix}-${onrampOrders.length}`;
    const asked: string[] = [];
    let paycrestSays: "awaiting_deposit" | "paid" = "awaiting_deposit";
    const readOrder = async (providerOrderId: string) => {
      asked.push(providerOrderId);
      return providerOrderId === orderId ? { providerOrderId, status: paycrestSays } : null;
    };

    expect(await solanaTopUps.pollOpen(unit, readOrder as never)).toBe(0);
    expect((await stored(topUp.topup_id)).state).toBe("created");
    expect(asked).toContain(orderId);

    paycrestSays = "paid";
    expect(await solanaTopUps.pollOpen(unit, readOrder as never)).toBeGreaterThanOrEqual(1);
    expect((await stored(topUp.topup_id)).state).toBe("bridging");
    expect(await solanaTopUps.pollOpen(unit, readOrder as never), "asking again changes nothing").toBe(0);
    expect(
      (await webhook(orderId, "payment_order.settled", { status: "paid" })).json().outcome,
      "a late webhook changes nothing",
    ).toBe("ignored");
  });

  it("bridges what Paycrest delivered when it is less than the order promised, even after waiting short", async () => {
    const user = await bridgeable("short2");
    await savedBank(user.userId);
    await call(user.access, "PUT", "/kyc", {
      full_name: "Tobi Adebayo",
      birth_date: "1990-01-01",
      bvn: "12345678901",
    });
    hopState.usdc = 9_500_000n;
    const tokenAccount = await usdcAccountOf(user.address);
    const { topUp, orderId } = await paidToHop(user.access);
    await bridge.advance(unit);
    expect((await stored(topUp.topup_id)).bridgeError).toBe("hop_short");
    clockOffsetMs = 16 * 60_000;
    try {
      await bridge.advance(unit);
    } finally {
      clockOffsetMs = 0;
    }
    expect((await stored(topUp.topup_id)).state).toBe("bridge_failed");

    delivered.set(orderId, 9_500_000n);
    expect(await solanaTopUps.matchDeliveredAmounts(unit)).toBe(1);
    expect(await stored(topUp.topup_id)).toMatchObject({
      state: "bridging",
      bridgeError: null,
      hopUnits: 9_500_000n,
      usdUnits: 9_410_000n,
    });
    await bridge.advance(unit);
    const burns = signedBurns.filter((signed) => signed.burn.tokenAccount === tokenAccount);
    expect(burns).toHaveLength(1);
    expect(burns[0]!.burn.amount).toBe(9_500_000n);
    expect(await solanaTopUps.matchDeliveredAmounts(unit), "a signed burn is never changed").toBe(0);
  });

  it("follows a top-up Paycrest is refunding until it is refunded, without a webhook", async () => {
    const user = await bridgeable("refund");
    await savedBank(user.userId);
    await call(user.access, "PUT", "/kyc", {
      full_name: "Tobi Adebayo",
      birth_date: "1990-01-01",
      bvn: "12345678901",
    });
    const topUp = (await call(user.access, "POST", "/topups/bank", { naira: "13763.20" })).json();
    const orderId = `onramp-${suffix}-${onrampOrders.length}`;
    let paycrestSays: "refunding" | "refunded" = "refunding";
    const readOrder = async (providerOrderId: string) =>
      providerOrderId === orderId ? { providerOrderId, status: paycrestSays } : null;

    await solanaTopUps.pollOpen(unit, readOrder as never);
    expect((await stored(topUp.topup_id)).state).toBe("refunding");
    paycrestSays = "refunded";
    await solanaTopUps.pollOpen(unit, readOrder as never);
    expect((await stored(topUp.topup_id)).state).toBe("refunded");
    expect((await call(user.access, "GET", `/topups/${topUp.topup_id}`)).json().state).toBe("refunded");
  });

  it("shows a top-up as paid only once Paycrest has the naira, and one it holds for review as being checked", async () => {
    const user = await bridgeable("held");
    await savedBank(user.userId);
    await call(user.access, "PUT", "/kyc", {
      full_name: "Tobi Adebayo",
      birth_date: "1990-01-01",
      bvn: "12345678901",
    });
    const topUp = (await call(user.access, "POST", "/topups/bank", { naira: "13763.20" })).json();
    const orderId = `onramp-${suffix}-${onrampOrders.length}`;
    let paycrestSays: Record<string, unknown> = { status: "awaiting_deposit" };
    const asked: string[] = [];
    const readOrder = async (providerOrderId: string) => {
      asked.push(providerOrderId);
      return providerOrderId === orderId ? { providerOrderId, ...paycrestSays } : null;
    };
    const told: { topUpId: string; state: string; reason?: string }[] = [];
    const poll = (scope: "all" | "moving") =>
      solanaTopUps.pollOpen(unit, readOrder as never, scope, (change) => told.push(change));
    const mine = async () =>
      ((await call(user.access, "GET", "/activity")).json().items as { ref_id: string }[]).filter(
        (item) => item.ref_id === topUp.topup_id,
      );
    const seen = async () => (await call(user.access, "GET", `/topups/${topUp.topup_id}`)).json();

    await poll("moving");
    expect((await stored(topUp.topup_id)).state, "nobody has paid yet").toBe("created");
    expect(await mine(), "an unpaid top-up is not money, so it is not listed").toEqual([]);

    paycrestSays = { status: "deposit_received", held: true };
    await poll("moving");
    expect((await stored(topUp.topup_id)).state).toBe("reviewing");
    expect((await stored(topUp.topup_id)).heldAt).not.toBeNull();
    expect(await seen(), "older apps still read it as on its way").toMatchObject({
      state: "paid_in",
      hold: "review",
    });
    expect(await mine()).toEqual([expect.objectContaining({ status: "pending", reason: "under_review" })]);
    await poll("moving");
    await poll("all");
    expect(told, "a hold is told once").toEqual([
      expect.objectContaining({ topUpId: topUp.topup_id, state: "reviewing" }),
    ]);

    asked.length = 0;
    await poll("moving");
    expect(asked, "a review can take days: the quick pass leaves it to the slow one").not.toContain(orderId);
    await poll("all");
    expect(asked).toContain(orderId);

    paycrestSays = { status: "paid" };
    await poll("all");
    expect(["delivered", "bridging"]).toContain((await stored(topUp.topup_id)).state);
    expect((await seen()).hold).toBeNull();
    expect((await mine())[0]).toMatchObject({ reason: null });
  });

  it("puts a top-up already counted as paid back to being checked, and says why Paycrest sent one back", async () => {
    const user = await bridgeable("heldlate");
    await savedBank(user.userId);
    await call(user.access, "PUT", "/kyc", {
      full_name: "Tobi Adebayo",
      birth_date: "1990-01-01",
      bvn: "12345678901",
    });
    const topUp = (await call(user.access, "POST", "/topups/bank", { naira: "13763.20" })).json();
    const orderId = `onramp-${suffix}-${onrampOrders.length}`;
    let paycrestSays: Record<string, unknown> = { status: "processing" };
    const readOrder = async (providerOrderId: string) =>
      providerOrderId === orderId ? { providerOrderId, ...paycrestSays } : null;
    const told: { state: string; reason?: string }[] = [];
    const poll = () => solanaTopUps.pollOpen(unit, readOrder as never, "all", (change) => told.push(change));

    await poll();
    expect((await stored(topUp.topup_id)).state).toBe("paid_in");
    paycrestSays = { status: "deposit_received", held: true };
    await poll();
    expect((await stored(topUp.topup_id)).state).toBe("reviewing");

    paycrestSays = { status: "refunded", reason: "payer_mismatch" };
    await poll();
    expect(await stored(topUp.topup_id)).toMatchObject({ state: "refunded", refundReason: "payer_mismatch" });
    expect((await call(user.access, "GET", `/topups/${topUp.topup_id}`)).json()).toMatchObject({
      state: "refunded",
      hold: null,
      refund_reason: "payer_mismatch",
    });
    const activity = (await call(user.access, "GET", "/activity")).json().items as { ref_id: string }[];
    expect(activity.find((item) => item.ref_id === topUp.topup_id)).toMatchObject({
      status: "refunded",
      reason: "payer_mismatch",
    });
    expect(told.at(-1)).toMatchObject({ state: "refunded", reason: "payer_mismatch" });
  });

  it("sends top-up refunds only to an account the user marked as theirs", async () => {
    const user = await bridgeable("ownonly");
    await call(user.access, "PUT", "/kyc", {
      full_name: "Tobi Adebayo",
      birth_date: "1990-01-01",
      bvn: "12345678901",
    });
    const someoneElse = await savedBank(user.userId, false);
    const refused = await call(user.access, "POST", "/topups/bank", { naira: "13763.20" });
    expect(refused.json().error.code).toBe("refund_account_required");
    const named = await call(user.access, "POST", "/topups/bank", {
      naira: "13763.20",
      refund_recipient_id: someoneElse,
    });
    expect(named.statusCode, "naming someone else's account does not work either").toBe(404);

    await savedBank(user.userId, true);
    expect((await call(user.access, "POST", "/topups/bank", { naira: "13763.20" })).statusCode).toBe(201);
  });

  it("burns once when two API processes bridge the same top-up", async () => {
    const user = await bridgeable("twoproc");
    await savedBank(user.userId);
    await call(user.access, "PUT", "/kyc", {
      full_name: "Tobi Adebayo",
      birth_date: "1990-01-01",
      bvn: "12345678901",
    });
    hopState.usdc = 1_000n * DOLLAR;
    const tokenAccount = await usdcAccountOf(user.address);
    const { topUp } = await paidToHop(user.access);
    const other = createTopUpBridge(bridgeDeps);
    await Promise.all([bridge.advance(unit), other.advance(unit)]);
    const row = await stored(topUp.topup_id);
    const raws = signedBurns
      .filter((signed) => signed.burn.tokenAccount === tokenAccount)
      .map((signed) => signed.raw);
    expect(
      broadcasts.filter((raw) => raws.includes(raw)),
      "only the burn that was recorded is sent",
    ).toEqual([row.bridgeRawTx]);
    receipts.set(row.bridgeTxHash!, "success");
    forwards.set(row.bridgeTxHash!, { forwardState: "COMPLETE", mintTx: null });
    await other.advance(unit);
    expect((await stored(topUp.topup_id)).state).toBe("delivered");
  });

  it("leaves a top-up for ops when the hop is short of USDC, and never burns for it", async () => {
    const user = await bridgeable("short");
    await savedBank(user.userId);
    await call(user.access, "PUT", "/kyc", {
      full_name: "Tobi Adebayo",
      birth_date: "1990-01-01",
      bvn: "12345678901",
    });
    hopState.usdc = 0n;
    const tokenAccount = await usdcAccountOf(user.address);
    const { topUp } = await paidToHop(user.access);
    await bridge.advance(unit);
    expect(await stored(topUp.topup_id)).toMatchObject({
      state: "bridging",
      bridgeError: "hop_short",
      bridgeTxHash: null,
    });

    clockOffsetMs = 16 * 60_000;
    try {
      await bridge.advance(unit);
    } finally {
      clockOffsetMs = 0;
    }
    expect(await stored(topUp.topup_id)).toMatchObject({ state: "bridge_failed", bridgeError: "hop_short" });
    expect(bridgeLog.at(-1)).toContain(`${topUp.topup_id} bridge_failed (hop_short)`);
    expect(signedBurns.filter((signed) => signed.burn.tokenAccount === tokenAccount)).toEqual([]);
    expect((await call(user.access, "GET", `/topups/${topUp.topup_id}`)).json().state).toBe("paid_in");
    expect((await call(user.access, "GET", "/balance")).json().on_the_way_usd).toBe("9.91");
  });

  it("marks a burn that reverted on Base for ops", async () => {
    const user = await bridgeable("revert");
    await savedBank(user.userId);
    await call(user.access, "PUT", "/kyc", {
      full_name: "Tobi Adebayo",
      birth_date: "1990-01-01",
      bvn: "12345678901",
    });
    hopState.usdc = 1_000n * DOLLAR;
    const { topUp } = await paidToHop(user.access);
    await bridge.advance(unit);
    const row = await stored(topUp.topup_id);
    receipts.set(row.bridgeTxHash!, "reverted");
    await bridge.advance(unit);
    expect(await stored(topUp.topup_id)).toMatchObject({
      state: "bridge_failed",
      bridgeError: "burn_reverted",
    });
  });

  it("tops up straight into the Solana wallet, and falls back to the hop only when Paycrest has no provider", async () => {
    const user = await bridgeable("direct");
    await savedBank(user.userId);
    await call(user.access, "PUT", "/kyc", {
      full_name: "Tobi Adebayo",
      birth_date: "1990-01-01",
      bvn: "12345678901",
    });
    solanaRouteDown = false;
    try {
      const reply = await call(user.access, "POST", "/topups/bank", { naira: "13763.20" });
      expect(reply.statusCode).toBe(201);
      const topUp = reply.json();
      expect(topUp.usd, "no bridge fee on the direct route").toBe("10.00");
      expect(onrampOrders.at(-1)?.recipient).toEqual({ address: user.address, network: "solana" });
      expect((await stored(topUp.topup_id)).hopUnits).toBeNull();
      const orderId = `onramp-${suffix}-${onrampOrders.length}`;
      await webhook(orderId, "payment_order.settled", { status: "paid" });
      expect((await stored(topUp.topup_id)).state, "Paycrest delivered to the wallet itself").toBe(
        "delivered",
      );

      const withoutHop = createSolanaTopUps({ config, onramp, now });
      const direct = await withoutHop.create(unit, user.userId, { naira: "13763.20" });
      expect(direct.usd, "the direct route needs no Base hop").toBe("10.00");
    } finally {
      solanaRouteDown = true;
    }

    const fallback = await call(user.access, "POST", "/topups/bank", { naira: "13763.20" });
    expect(fallback.statusCode).toBe(201);
    expect(onrampOrders.at(-1)?.recipient).toEqual({ address: HOP, network: "base" });
    expect(fallback.json().usd).toBe("9.91");

    const withoutHop = createSolanaTopUps({ config, onramp, now });
    await expect(withoutHop.create(unit, user.userId, { naira: "13763.20" })).rejects.toMatchObject({
      status: 422,
      code: "provider_rejected",
    });
  });

  it("finds fliq people by name, and by email only in full and without showing it", async () => {
    const searcher = await holder("finder", 0n);
    const target = await holder("findme", 0n);
    const byHandle = (await call(searcher.access, "GET", `/people/find?q=@${target.name}`)).json();
    expect(byHandle.items).toEqual([{ handle: target.name, display_name: "findme", photo_url: null }]);

    const email = `sol+findme-${suffix}@example.test`;
    expect(
      (await call(searcher.access, "GET", `/people/find?q=${encodeURIComponent(email)}`)).json().items,
    ).toHaveLength(1);
    const partial = email.slice(0, -3);
    expect(
      (await call(searcher.access, "GET", `/people/find?q=${encodeURIComponent(partial)}`)).json().items,
    ).toEqual([]);
    expect(JSON.stringify(byHandle)).not.toContain("@example.test");
    expect((await call(searcher.access, "GET", "/people/find?q=a")).statusCode).toBe(400);
  });

  it("limits people searches", async () => {
    const searcher = await holder("flood", 0n);
    let last = 0;
    for (let i = 0; i < 31; i += 1)
      last = (await call(searcher.access, "GET", "/people/find?q=zz")).statusCode;
    expect(last).toBe(429);
  });

  it("lists sends both ways in activity, in plain words", async () => {
    const payer = await holder("actpay", 50n);
    const payee = await holder("actget", 0n);
    const draft = (
      await call(payer.access, "POST", "/sends/dollars", { to: { person: payee.name }, usd: "7" })
    ).json();
    const unapproved = (await call(payer.access, "GET", "/activity")).json().items;
    expect(
      unapproved.some((entry: { ref_id: string }) => entry.ref_id === draft.send_id),
      "A draft is not money",
    ).toBe(false);
    await call(payer.access, "POST", `/sends/${draft.send_id}/approve`, { stamp: "s" });
    expect((await call(payer.access, "GET", "/activity")).json().items).toContainEqual(
      expect.objectContaining({
        kind: "transfer_out",
        status: "pending",
        usd: "7.00",
        party: expect.objectContaining({ name: "actget" }),
      }),
    );
    expect((await call(payee.access, "GET", "/activity")).json().items).toContainEqual(
      expect.objectContaining({
        kind: "transfer_in",
        usd: "7.00",
        party: expect.objectContaining({ name: "actpay" }),
      }),
    );

    const outside = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
    accounts.add(outside);
    const toWallet = (
      await call(payer.access, "POST", "/sends/dollars", { to: { address: outside }, usd: "2" })
    ).json();
    await call(payer.access, "POST", `/sends/${toWallet.send_id}/approve`, { stamp: "s" });
    expect((await call(payer.access, "GET", "/activity")).json().items).toContainEqual(
      expect.objectContaining({
        ref_id: toWallet.send_id,
        kind: "transfer_out",
        party: expect.objectContaining({ name: "Solana wallet 7xKXtg...gAsU" }),
      }),
    );
  });

  it("gives saved recipients a bank name and currency for the web", async () => {
    const user = await holder("plain", 0n);
    await savedBank(user.userId);
    const items = (await call(user.access, "GET", "/recipients?plain=1")).json().items;
    expect(items[0]).toMatchObject({ account_last4: "6789", currency: "NGN" });
    expect(typeof items[0].bank_name).toBe("string");
  });

  it("makes an agent a capped wallet signer with two passkey approvals, and revokes it with a third", async () => {
    const owner = await holder("agentowner", 10n);
    const agentId = `bot-${suffix}.${config.nearRootAccount}`;
    await unit((tx) =>
      tx.agent.create({
        data: {
          id: agentId,
          userId: owner.userId,
          owner: `${owner.name}.${config.nearRootAccount}`,
          name: "Bot",
          publicKey: "ed25519:5FjQ8mT3vXk2NcR7yLpW9sBdH4uZaE6gKoJt1qMi9kQ",
          capCurrency: "USD",
          dailyCapMinor: 10_000n,
          perPayoutCapMinor: 2_500n,
          currencies: ["NGN"],
          savedAccountsOnly: true,
          expiresAt: new Date(START.getTime() + 86_400_000),
        },
      }),
    );
    const bad = await call(owner.access, "POST", `/agents/${agentId}/wallet-signer`, {
      per_payment_usd: "0",
    });
    expect(bad.statusCode).toBe(400);

    const started = (
      await call(owner.access, "POST", `/agents/${agentId}/wallet-signer`, { per_payment_usd: "25" })
    ).json();
    expect(started).toMatchObject({
      agent_id: agentId,
      state: "user_pending",
      approval: { rp_id: config.rpId },
    });
    expect(JSON.parse(started.approval.body)).toMatchObject({
      type: "ACTIVITY_TYPE_CREATE_USERS_V4",
      organizationId: owner.subOrg,
    });
    expect(await unit((tx) => agentSigners.keyFor(tx, agentId)), "No key before it is active").toBeNull();

    const user = (
      await call(owner.access, "POST", `/agents/${agentId}/wallet-signer/approve`, { stamp: "p1" })
    ).json();
    expect(user.state).toBe("policy_pending");
    expect(JSON.parse(user.approval.body)).toMatchObject({
      agentUserId: "tk-agent-user",
      capUnits: "25000000",
    });

    const active = (
      await call(owner.access, "POST", `/agents/${agentId}/wallet-signer/approve`, { stamp: "p2" })
    ).json();
    expect(active).toEqual({ agent_id: agentId, state: "active", approval: null });
    expect(ownerRelays.slice(-2).map((entry) => entry.stamp)).toEqual([
      { header: "X-Stamp-WebAuthn", value: "p1" },
      { header: "X-Stamp-WebAuthn", value: "p2" },
    ]);
    const key = await unit((tx) => agentSigners.keyFor(tx, agentId));
    expect(key?.capUnits).toBe(25n * DOLLAR);

    const revoking = (await call(owner.access, "POST", `/agents/${agentId}/wallet-signer/revoke`)).json();
    expect(revoking.state).toBe("revoke_pending");
    expect(JSON.parse(revoking.approval.body).type).toBe("ACTIVITY_TYPE_DELETE_USERS");
    const revoked = (
      await call(owner.access, "POST", `/agents/${agentId}/wallet-signer/approve`, { stamp: "p3" })
    ).json();
    expect(revoked.state).toBe("revoked");
    expect(await unit((tx) => agentSigners.keyFor(tx, agentId))).toBeNull();

    const stranger = await holder("agentstranger", 0n);
    expect(
      (await call(stranger.access, "POST", `/agents/${agentId}/wallet-signer`, { per_payment_usd: "5" }))
        .statusCode,
    ).toBe(404);
  });

  it("keeps identity details once, encrypted, and says whether they are done", async () => {
    const user = await holder("kyc", 0n);
    expect((await call(user.access, "GET", "/kyc")).json()).toEqual({ status: "required" });
    const bad = await call(user.access, "PUT", "/kyc", {
      full_name: "Tobi",
      birth_date: "1990-01-01",
      bvn: "1",
    });
    expect(bad.statusCode).toBe(400);
    expect((await call(user.access, "GET", "/kyc")).json().status).toBe("required");

    const saved = await call(user.access, "PUT", "/kyc", {
      full_name: "Tobi Adebayo",
      birth_date: "1990-01-01",
      nin: "12345678901",
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toEqual({ status: "done" });
    expect((await call(user.access, "GET", "/kyc")).json()).toEqual({ status: "done" });
    const stored = await unit((tx) => tx.kycProfile.findUniqueOrThrow({ where: { userId: user.userId } }));
    expect(Buffer.from(stored.idNumberCipher).toString("utf8")).not.toContain("12345678901");

    await savedBank(user.userId);
    const topUp = await call(user.access, "POST", "/topups/bank", { naira: "13763.20" });
    expect(topUp.statusCode, "a top-up reuses the saved details").toBe(201);
    expect(onrampOrders.at(-1)?.kyc.idDocument).toEqual({ type: "nationalID", number: "12345678901" });
  });

  it("gives an account made before dollar wallets a wallet with a new passkey that also signs in", async () => {
    const { access, userId } = await signedUp("move");
    const origin = config.origins[0] as string;
    const options = (await call(access, "POST", "/money/wallet/options")).json();
    expect(isoBase64URL.toUTF8String(options.options.user.id)).toBe(userId);

    const garbage = await call(access, "POST", "/money/wallet", {
      challenge_id: options.challenge_id,
      credential: { id: "x" },
    });
    expect(garbage.statusCode).toBe(400);
    expect(await unit((tx) => tx.solanaWallet.findUnique({ where: { userId } }))).toBeNull();

    const other = await signedUp("move-other");
    const fresh = (await call(access, "POST", "/money/wallet/options")).json();
    const stolen = await call(other.access, "POST", "/money/wallet", {
      challenge_id: fresh.challenge_id,
      credential: noneAttestation(fresh.options, config.rpId, origin),
    });
    expect(stolen.statusCode, "a challenge works only for the account that asked").toBe(401);

    const next = (await call(access, "POST", "/money/wallet/options")).json();
    const credential = noneAttestation(next.options, config.rpId, origin);
    const reply = await call(access, "POST", "/money/wallet", {
      challenge_id: next.challenge_id,
      credential,
    });
    expect(reply.statusCode).toBe(201);
    const wallet = await unit((tx) => tx.solanaWallet.findUniqueOrThrow({ where: { userId } }));
    expect(reply.json()).toMatchObject({ address: wallet.address, balance: "0.00" });
    expect(created.at(-1)).toBe(userId);
    const passkey = await unit((tx) =>
      tx.passkeyCredential.findUnique({ where: { credentialId: credential.id } }),
    );
    expect(passkey?.userId, "the new passkey signs in to the same account").toBe(userId);

    expect((await call(access, "POST", "/money/wallet/options")).statusCode).toBe(409);
  });

  it("keeps the new passkey for sign-in when Turnkey fails to make the wallet, and lets the person try again", async () => {
    const { access, userId } = await signedUp("move-fail");
    const origin = config.origins[0] as string;
    const options = (await call(access, "POST", "/money/wallet/options")).json();
    const credential = noneAttestation(options.options, config.rpId, origin);
    const createWallet = wallets.createWallet;
    wallets.createWallet = async () => {
      throw new TurnkeyError("down", 503);
    };
    try {
      const failed = await call(access, "POST", "/money/wallet", {
        challenge_id: options.challenge_id,
        credential,
      });
      expect(failed.statusCode).toBeGreaterThanOrEqual(500);
    } finally {
      wallets.createWallet = createWallet;
    }
    const passkey = await unit((tx) =>
      tx.passkeyCredential.findUnique({ where: { credentialId: credential.id } }),
    );
    expect(passkey?.userId).toBe(userId);
    expect(await unit((tx) => tx.solanaWallet.findUnique({ where: { userId } }))).toBeNull();

    const retry = (await call(access, "POST", "/money/wallet/options")).json();
    const again = await call(access, "POST", "/money/wallet", {
      challenge_id: retry.challenge_id,
      credential: noneAttestation(retry.options, config.rpId, origin),
    });
    expect(again.statusCode).toBe(201);
  });
});
