import { randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { planHolders, runMigration, sha256, totalOf, type ViewBalance } from "../scripts/vault-migration.js";

// Throwaway local database only; Prisma loads .env, which may point at a shared one.
const enabled = /@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? "");

describe.skipIf(!enabled)("running the vault migration plan", () => {
  if (!enabled) {
    it("needs DATABASE_URL pointing at a local database", () => {});
    return;
  }

  const db = new PrismaClient();
  const suffix = randomBytes(4).toString("hex");
  const vault = new Map<string, { available: string; reserved: string }>();
  const view: ViewBalance = async (account) => vault.get(account) ?? null;
  const userIds: string[] = [];
  const paid: { address: string; units: bigint }[] = [];
  const pay = async (address: string, units: bigint) => {
    paid.push({ address, units });
    return `sig-${paid.length}`;
  };

  async function person(label: string, available: bigint, wallet: "ready" | "not ready" | null) {
    const id = `usr_mig${label}${suffix}`;
    const nearAccount = `mig${label}${suffix}.fliq.near`;
    await db.user.create({ data: { id, nearAccount } });
    if (wallet)
      await db.solanaWallet.create({
        data: {
          id: `sow_mig${label}${suffix}`,
          userId: id,
          subOrganizationId: `org-mig${label}${suffix}`,
          walletId: "w",
          address: `mig${label}${suffix}`.padEnd(32, "1"),
          usdcAccountReady: wallet === "ready",
        },
      });
    vault.set(nearAccount, { available: available.toString(), reserved: "0" });
    userIds.push(id);
    return { id, nearAccount };
  }

  async function planText() {
    const holders = await planHolders(db, view);
    return JSON.stringify(
      {
        generated_at: "2026-12-12T09:00:00Z",
        vault: "vault.fliq.near",
        total_units: totalOf(holders).toString(),
        holders,
      },
      null,
      2,
    );
  }

  beforeAll(async () => {
    await person("ready", 20_000_000n, "ready");
    await person("nowallet", 5_000_000n, null);
    await person("notready", 1_000_000n, "not ready");
  });

  afterAll(async () => {
    await db.vaultMigrationPayment.deleteMany({ where: { userId: { in: userIds } } });
    await db.solanaWallet.deleteMany({ where: { userId: { in: userIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.$disconnect();
  });

  it("is a dry run by default and pays nothing", async () => {
    const text = await planText();
    const result = await runMigration({ db, view, planText: text, executeHash: null, pay });
    expect(result.mode).toBe("dry run");
    expect(result.plan_sha256).toBe(sha256(text));
    expect(result.to_pay).toEqual([
      {
        near_account: `migready${suffix}.fliq.near`,
        address: `migready${suffix}`.padEnd(32, "1"),
        units: "20000000",
      },
      {
        near_account: `mignotready${suffix}.fliq.near`,
        address: `mignotready${suffix}`.padEnd(32, "1"),
        units: "1000000",
      },
    ]);
    expect(result.skipped.map((entry) => entry.reason), "A wallet with no USDC account is paid too").toEqual([
      "no wallet yet",
    ]);
    expect(paid).toEqual([]);
  });

  it("refuses --execute with another plan's hash", async () => {
    const text = await planText();
    await expect(
      runMigration({ db, view, planText: text, executeHash: "0".repeat(64), pay }),
    ).rejects.toThrow(/sha256/);
    expect(paid).toEqual([]);
  });

  it("refuses a plan that no longer matches the vault", async () => {
    const text = await planText();
    vault.set(`migready${suffix}.fliq.near`, { available: "25000000", reserved: "0" });
    try {
      await expect(
        runMigration({ db, view, planText: text, executeHash: sha256(text), pay }),
      ).rejects.toThrow(/no longer matches/);
    } finally {
      vault.set(`migready${suffix}.fliq.near`, { available: "20000000", reserved: "0" });
    }
    expect(paid).toEqual([]);
  });

  it("refuses a plan someone edited", async () => {
    const plan = JSON.parse(await planText());
    plan.holders[0].solana_address = "Attacker111111111111111111111111";
    const text = JSON.stringify(plan);
    await expect(runMigration({ db, view, planText: text, executeHash: sha256(text), pay })).rejects.toThrow(
      /no longer matches/,
    );
  });

  it("pays each ready holder once, and never again on a second run", async () => {
    const text = await planText();
    const first = await runMigration({ db, view, planText: text, executeHash: sha256(text), pay });
    expect(first.paid).toEqual([
      { near_account: `migready${suffix}.fliq.near`, signature: "sig-1" },
      { near_account: `mignotready${suffix}.fliq.near`, signature: "sig-2" },
    ]);
    expect(paid).toEqual([
      { address: `migready${suffix}`.padEnd(32, "1"), units: 20_000_000n },
      { address: `mignotready${suffix}`.padEnd(32, "1"), units: 1_000_000n },
    ]);

    const second = await runMigration({ db, view, planText: text, executeHash: sha256(text), pay });
    expect(second.paid).toEqual([]);
    expect(second.skipped[0]?.reason).toBe("already paid in sig-1");
    expect(paid).toHaveLength(2);
  });
});
