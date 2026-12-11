import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MockVault } from "../packages/chains/vault/index.js";
import { MockProvisioner } from "../apps/api/src/accounts.js";
import { buildApp } from "../apps/api/src/app.js";
import type { EmailSender } from "../apps/api/src/auth/email-links.js";
import { loadConfig } from "../apps/api/src/config.js";
import { createDatabase, unitOf } from "../apps/api/src/db.js";
import { createHandlers } from "../apps/api/src/handlers.js";
import { DEFAULT_VELOCITY } from "../apps/api/src/payouts.js";
import { sandboxAdapters } from "../apps/api/src/sandbox.js";
import { attestationFrom, createSolanaWallets } from "../apps/api/src/solana-wallet.js";
import { createWebhookHandler } from "../apps/api/src/webhooks.js";
import { encrypt, keyedHash } from "../packages/db/src/crypto.js";
import { DEFAULT_ROUTING_CONFIG, NO_SIGNALS } from "../packages/domain/routing.js";
import type { OrderStatus, ProviderAdapter } from "../packages/providers/types.js";
import {
  TurnkeyError,
  type StampedRequest,
  type Wallet,
  type WalletService,
} from "../packages/wallet/index.js";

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
  let relayFails = false;
  let txStatus = "PENDING";
  const wallets: WalletService = {
    createWallet: async () => {
      throw new Error("not used");
    },
    getBalance: async (wallet: Wallet) => balances.get(wallet.address) ?? 0n,
    prepareUsdcTransfer: async ({ from }) => ({
      unsignedTransaction: "aa",
      signWiths: [from.address],
      caip2: "solana:mainnet",
      recentBlockhash: "11111111111111111111111111111111",
      lastValidBlockHeight: 100n,
    }),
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
    createAgentSigner: async () => {
      throw new Error("not used");
    },
  };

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
  const solana = createSolanaWallets({ config, wallets, cashOut: paycrest, now });
  const app = buildApp({
    config,
    unit,
    handlers: createHandlers({ ...base, solana }),
    webhooks: createWebhookHandler({ unit, adapters: [paycrest], dataKey: config.dataKey }),
  });
  const appWithoutFlag = buildApp({ config, unit, handlers: createHandlers(base) });

  const userIds: string[] = [];

  async function holder(label: string, dollars: bigint) {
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
    return {
      access: session.access_token as string,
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

  async function savedBank(userId: string) {
    const id = `rcp_${randomBytes(4).toString("hex")}`;
    await unit((tx) =>
      tx.recipient.create({
        data: {
          id,
          userId,
          institutionCode: "GTBINGLA",
          accountCipher: encrypt("0123456789", config.dataKey),
          nameCipher: encrypt("Tobi A.", config.dataKey),
          lookupHash: keyedHash(`GTBINGLA:0123456789:${id}`, config.hashKey),
          savedAt: START,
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
    expect(reply.json()).toEqual({ usd: "50.00", on_the_way_usd: "0.00", home: null });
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

  it("marks a send Turnkey refuses as failed and frees its hold", async () => {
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
    expect((await call(user.access, "GET", `/money/sends/${draft.send_id}`)).json().state).toBe("failed");
    const hold = await unit((tx) => tx.spendHold.findUnique({ where: { ref: `solana:${draft.send_id}` } }));
    expect(hold?.released).toBe(true);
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
});
