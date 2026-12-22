import { randomBytes } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../apps/api/src/config.js";
import { createDatabase, unitOf } from "../apps/api/src/db.js";
import { listActivity } from "../apps/api/src/activity.js";
import { vaultBalance } from "../apps/api/src/vault.js";
import {
  SELF_HOLD_MS,
  createVaultAutopay,
  holdForOwnMove,
  memoFor,
  type AutopayWallets,
} from "../apps/api/src/vault-autopay.js";
import type { VaultClient } from "../packages/chains/vault/index.js";
import { SolanaError, type LandedState } from "../packages/wallet/index.js";

// Throwaway local database only; Prisma loads .env, which may point at a shared one.
const enabled =
  /@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? "") &&
  Boolean(process.env.FLIQ_ACCESS_SECRET);

const OLD = new Date("2026-12-01T09:00:00Z");
const NEW = new Date("2026-12-20T09:00:00Z");
const DOLLAR = 1_000_000n;

describe.skipIf(!enabled)("paying old vault balances to new wallets", () => {
  if (!enabled) {
    it("needs DATABASE_URL pointing at a local database", () => {});
    return;
  }

  const db = createDatabase();
  const unit = unitOf(db);
  const suffix = randomBytes(4).toString("hex");
  const userIds: string[] = [];
  let clock = new Date("2026-12-22T21:00:00Z");
  const vault = new Map<string, { available: bigint; reserved: bigint }>();
  const alerts: string[] = [];

  // A fake chain: every signed transfer, every broadcast, and what Solana says about each signature.
  type Chain = {
    treasury: bigint;
    signed: { to: string; units: bigint; memo: string; signature: string }[];
    broadcasts: string[];
    states: Map<string, LandedState | "expired">;
    memos: Map<string, string>;
    broadcastFails: SolanaError | Error | null;
    onSign?: () => Promise<void>;
  };
  let chain: Chain;
  const wallets: AutopayWallets = {
    signTreasurySend: async (to, units, memo) => {
      await chain.onSign?.();
      const signature = `sig${chain.signed.length + 1}${suffix}`;
      chain.signed.push({ to, units, memo, signature });
      return { signature, wire: `wire-${signature}`, lastValidBlockHeight: 1000n };
    },
    treasuryBalance: async () => chain.treasury,
    findTreasuryMemo: async (memo) => chain.memos.get(memo) ?? null,
    broadcast: async (wire) => {
      chain.broadcasts.push(wire);
      if (chain.broadcastFails) throw chain.broadcastFails;
      const signature = wire.replace(/^wire-/, "");
      if (!chain.states.has(signature)) chain.states.set(signature, "confirmed");
    },
    signatureState: async (signature) => {
      // A signature Solana has not seen is pending until the test says its blockhash expired, as on chain.
      const state = chain.states.get(signature) ?? "pending";
      if (state === "expired") return { state: "failed", error: "expired before it landed" };
      return { state, error: state === "failed" ? "custom program error" : null };
    },
  };

  let on = true;
  const autopay = (overrides: Partial<Parameters<typeof createVaultAutopay>[0]> = {}) =>
    createVaultAutopay({
      unit,
      wallets,
      view: async (account) => vault.get(account) ?? { available: 0n, reserved: 0n },
      enabled: () => on,
      alert: (message) => alerts.push(message),
      now: () => clock,
      settleChecks: 1,
      settleCheckMs: 1,
      ...overrides,
    });

  let count = 0;
  async function holder(available: bigint, options: { wallet?: boolean; createdAt?: Date; reserved?: bigint } = {}) {
    count += 1;
    const id = `usr_vap${count}${suffix}`;
    const nearAccount = `vap${count}${suffix}.fliq.near`;
    await db.user.create({ data: { id, nearAccount, createdAt: options.createdAt ?? OLD } });
    const address = `vap${count}${suffix}`.padEnd(32, "1");
    if (options.wallet !== false)
      await db.solanaWallet.create({
        data: { id: `sow_vap${count}${suffix}`, userId: id, subOrganizationId: `org-vap${count}${suffix}`, walletId: "w", address },
      });
    vault.set(nearAccount, { available, reserved: options.reserved ?? 0n });
    userIds.push(id);
    return { id, nearAccount, address };
  }
  const row = (userId: string) => db.vaultMigrationPayment.findUniqueOrThrow({ where: { userId } });

  beforeEach(() => {
    on = true;
    alerts.length = 0;
    chain = { treasury: 100n * DOLLAR, signed: [], broadcasts: [], states: new Map(), memos: new Map(), broadcastFails: null };
  });

  afterAll(async () => {
    await db.vaultMigrationPayment.deleteMany({ where: { userId: { in: userIds } } });
    await db.solanaWallet.deleteMany({ where: { userId: { in: userIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.$disconnect();
  });

  it("pays the live vault balance once, with the user's memo, and never again", async () => {
    const person = await holder(2_500_000n);
    expect(await autopay().payUser(person.id)).toBe("paid");
    expect(chain.signed).toEqual([
      { to: person.address, units: 2_500_000n, memo: memoFor(person.id), signature: `sig1${suffix}` },
    ]);
    const paid = await row(person.id);
    expect(paid).toMatchObject({ status: "paid", units: 2_500_000n, signature: `sig1${suffix}`, planHash: "autopay" });
    expect(paid.paidAt).not.toBeNull();

    vault.set(person.nearAccount, { available: 9_000_000n, reserved: 0n });
    expect(await autopay().payUser(person.id)).toBe("paid");
    await autopay().sweep();
    expect(chain.signed).toHaveLength(1);
  });

  it("pays once when two triggers race, and when the trigger races the sweep", async () => {
    const person = await holder(1_000_000n);
    const other = await holder(3_000_000n);
    const pay = autopay();
    const outcomes = await Promise.all([pay.payUser(person.id), pay.payUser(person.id), autopay().payUser(person.id)]);
    expect(outcomes.every((outcome) => outcome === "paid" || outcome === "busy")).toBe(true);
    await Promise.all([autopay().payUser(other.id), autopay().sweep(), autopay().sweep()]);
    expect(chain.signed.filter((sent) => sent.to === person.address)).toHaveLength(1);
    expect(chain.signed.filter((sent) => sent.to === other.address)).toHaveLength(1);
  });

  it("drops a transfer it signed if another worker took a stale claim meanwhile", async () => {
    const person = await holder(1_000_000n);
    chain.onSign = async () => {
      chain.onSign = undefined;
      clock = new Date(clock.getTime() + 6 * 60_000);
      expect(await autopay().payUser(person.id)).toBe("paid");
    };
    expect(await autopay().payUser(person.id)).toBe("busy");
    expect(chain.signed).toHaveLength(2);
    // The takeover signed and sent sig1 while the first worker was still signing sig2, which is never sent.
    expect(chain.broadcasts).toEqual([`wire-sig1${suffix}`]);
    expect(await row(person.id)).toMatchObject({ status: "paid", signature: `sig1${suffix}` });
  });

  it("leaves a send with no answer as sending, sends the same bytes again, and settles it by signature", async () => {
    const person = await holder(4_000_000n);
    chain.broadcastFails = new SolanaError("Solana RPC answered 503", "rpc");
    expect(await autopay().payUser(person.id)).toBe("sending");
    expect((await row(person.id)).status).toBe("sending");

    chain.broadcastFails = null;
    chain.states.set(`sig1${suffix}`, "pending");
    expect(await autopay().payUser(person.id)).toBe("sending");
    chain.states.set(`sig1${suffix}`, "confirmed");
    await autopay().sweep();
    expect(chain.signed).toHaveLength(1);
    expect(new Set(chain.broadcasts)).toEqual(new Set([`wire-sig1${suffix}`]));
    expect(await row(person.id)).toMatchObject({ status: "paid", signature: `sig1${suffix}` });
  });

  it("after a crash between storing and sending, checks the memo on chain before ever sending again", async () => {
    const person = await holder(5_000_000n);
    await db.vaultMigrationPayment.create({
      data: {
        userId: person.id,
        address: person.address,
        units: 5_000_000n,
        planHash: "autopay",
        status: "sending",
        signature: `lost${suffix}`,
        wire: `wire-lost${suffix}`,
        lastValidBlockHeight: 1000n,
        memo: memoFor(person.id),
      },
    });
    chain.states.set(`lost${suffix}`, "expired");
    chain.memos.set(memoFor(person.id), `landed${suffix}`);
    expect(await autopay().payUser(person.id)).toBe("paid");
    expect(chain.signed).toEqual([]);
    expect(await row(person.id)).toMatchObject({ status: "paid", signature: `landed${suffix}` });
  });

  it("pays again only after the stored transfer is proven never to have landed", async () => {
    const person = await holder(5_000_000n);
    chain.broadcastFails = new Error("socket hang up");
    expect(await autopay().payUser(person.id)).toBe("sending");
    chain.broadcastFails = null;
    chain.states.set(`sig1${suffix}`, "expired");
    const settled = await autopay().settle(await row(person.id));
    expect(settled).toBe("waiting");
    expect(chain.signed).toHaveLength(1);
    expect(await autopay().payUser(person.id)).toBe("paid");
    expect(chain.signed.map((sent) => sent.signature)).toEqual([`sig1${suffix}`, `sig2${suffix}`]);
    expect(await row(person.id)).toMatchObject({ status: "paid", signature: `sig2${suffix}` });
  });

  it("does not count a transfer Solana refused as sent", async () => {
    const person = await holder(1_000_000n);
    chain.broadcastFails = new SolanaError("Transaction simulation failed", "rejected");
    expect(await autopay().payUser(person.id)).toBe("waiting");
    expect((await row(person.id)).status).toBe("waiting");
  });

  it("waits and alerts when the treasury is short, then pays once it is topped up", async () => {
    const person = await holder(7_000_000n);
    chain.treasury = 6_999_999n;
    expect(await autopay().payUser(person.id)).toBe("waiting");
    expect(chain.signed).toEqual([]);
    expect(alerts.join()).toMatch(/treasury is low/);
    expect(await row(person.id)).toMatchObject({ status: "waiting", error: "treasury short" });
    chain.treasury = 50n * DOLLAR;
    await autopay().sweep();
    expect(chain.signed.filter((sent) => sent.to === person.address)).toHaveLength(1);
  });

  it("never pays someone the hand run paid or left to check", async () => {
    const paid = await holder(255_045n);
    const unsure = await holder(9_569n);
    await db.vaultMigrationPayment.create({
      data: { userId: paid.id, address: paid.address, units: 255_045n, planHash: "427aebfb", signature: `hand${suffix}`, status: "paid" },
    });
    await db.vaultMigrationPayment.create({
      data: { userId: unsure.id, address: unsure.address, units: 9_569n, planHash: "427aebfb" },
    });
    expect(await autopay().payUser(paid.id)).toBe("paid");
    expect(await autopay().payUser(unsure.id)).toBe("check");
    await autopay().sweep();
    expect(chain.signed.filter((sent) => [paid.address, unsure.address].includes(sent.to))).toEqual([]);
  });

  it("skips zero, reserved funds, no wallet, newer accounts, amounts above the limit, and the switch off", async () => {
    const empty = await holder(0n);
    const reserved = await holder(2_000_000n, { reserved: 1n });
    const noWallet = await holder(2_000_000n, { wallet: false });
    const newer = await holder(2_000_000n, { createdAt: NEW });
    const big = await holder(200n * DOLLAR);
    const off = await holder(1_000_000n);
    expect(await autopay().payUser(empty.id)).toBe("empty");
    expect(await autopay().payUser(reserved.id)).toBe("waiting");
    expect(await autopay().payUser(noWallet.id)).toBe("not a holder");
    expect(await autopay().payUser(newer.id)).toBe("not a holder");
    expect(await autopay().payUser(big.id)).toBe("large");
    expect(alerts.join()).toMatch(/above the limit/);
    // Nothing moved, so the old balance still shows and the user may still move it themselves.
    const bigClient = {
      getBalance: async () => ({ available: 200n * DOLLAR, reserved: 0n, total: 200n * DOLLAR }),
    } as unknown as VaultClient;
    expect(await vaultBalance(unit, bigClient, big.id)).toMatchObject({ available: "200.00" });
    expect(await holdForOwnMove(unit, big.id, clock)).toBe("held");
    on = false;
    expect(await autopay().payUser(off.id)).toBe("off");
    expect(await autopay().sweep()).toEqual({});
    expect(chain.signed).toEqual([]);
  });

  it("stays away while the user moves the old balance themselves, and refuses their move once paid", async () => {
    const mover = await holder(3_000_000n);
    expect(await holdForOwnMove(unit, mover.id, clock)).toBe("held");
    expect(await autopay().payUser(mover.id)).toBe("self");
    vault.set(mover.nearAccount, { available: 0n, reserved: 0n });
    clock = new Date(clock.getTime() + SELF_HOLD_MS + 1);
    expect(await autopay().payUser(mover.id)).toBe("empty");
    expect(chain.signed).toEqual([]);

    const paid = await holder(3_000_000n);
    expect(await autopay().payUser(paid.id)).toBe("paid");
    expect(await holdForOwnMove(unit, paid.id, clock)).toBe("moved");
  });

  it("hides the moved dollars from the old balance and lists the move in activity", async () => {
    const person = await holder(1_500_000n);
    expect(await autopay().payUser(person.id)).toBe("paid");
    const client = {
      getBalance: async () => ({ available: 1_500_000n, reserved: 0n, total: 1_500_000n }),
    } as unknown as VaultClient;
    expect(await vaultBalance(unit, client, person.id)).toMatchObject({ available: "0.00", total: "0.00" });

    const config = loadConfig();
    const page = await unit((tx) => listActivity(tx, config, person.id, "all", 20, undefined));
    const items = (page as { items: { party: { name: string }; usd: string; status: string; tx_hash: string | null }[] }).items;
    expect(items.find((item) => item.party.name === "Moved from your old fliq account")).toMatchObject({
      usd: "1.50",
      status: "received",
      tx_hash: `sig1${suffix}`,
    });
  });
});
