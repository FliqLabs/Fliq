import { createHash } from "node:crypto";
import type { PrismaClient } from "@prisma/client";

// Shared by the plan and run scripts, so the run recomputes the plan exactly as it was made.

export type Row = {
  user_id: string;
  near_account: string;
  available_units: string;
  reserved_units: string;
  solana_address: string | null;
  send_units: string;
  status: "ready" | "no wallet yet" | "nothing to move" | "has reserved funds";
};

export type Plan = { generated_at: string; vault: string; total_units: string; holders: Row[] };

export type ViewBalance = (account: string) => Promise<Record<string, unknown> | null>;

const units = (value: unknown): bigint =>
  typeof value === "string" && /^\d+$/.test(value) ? BigInt(value) : 0n;

export async function planHolders(db: PrismaClient, view: ViewBalance): Promise<Row[]> {
  const users = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    return tx.user.findMany({
      where: { nearAccount: { not: null } },
      select: { id: true, nearAccount: true },
      orderBy: { createdAt: "asc" },
    });
  });
  const wallets = await solanaWallets(db);
  const rows: Row[] = [];
  for (const user of users) {
    const account = user.nearAccount as string;
    const wallet = wallets.find((item) => item.userId === user.id) ?? null;
    const balance = await view(account);
    const available = units(balance?.available);
    const reserved = units(balance?.reserved);
    if (available === 0n && reserved === 0n) continue;
    rows.push({
      user_id: user.id,
      near_account: account,
      available_units: available.toString(),
      reserved_units: reserved.toString(),
      solana_address: wallet?.address ?? null,
      send_units: available.toString(),
      status: statusOf(available, reserved, wallet),
    });
  }
  return rows;
}

export const totalOf = (rows: Row[]) => rows.reduce((sum, row) => sum + BigInt(row.available_units), 0n);

export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

// Every field of every holder must match, in order. Any difference means the world moved since Frank read the plan.
export function differences(planned: Row[], now: Row[]): string[] {
  const key = (row: Row) => JSON.stringify(row);
  const out: string[] = [];
  const byUser = new Map(now.map((row) => [row.user_id, row]));
  for (const row of planned) {
    const fresh = byUser.get(row.user_id);
    if (!fresh) out.push(`${row.near_account}: no longer holds funds`);
    else if (key(fresh) !== key(row)) out.push(`${row.near_account}: ${key(row)} is now ${key(fresh)}`);
  }
  const plannedUsers = new Set(planned.map((row) => row.user_id));
  for (const row of now) if (!plannedUsers.has(row.user_id)) out.push(`${row.near_account}: not in the plan`);
  if (out.length === 0 && planned.map((row) => row.user_id).join() !== now.map((row) => row.user_id).join())
    out.push("holders are in a different order");
  return out;
}

export type RunResult = {
  plan_sha256: string;
  mode: "dry run" | "execute";
  to_pay: { near_account: string; address: string; units: string }[];
  skipped: { near_account: string; reason: string }[];
  paid: { near_account: string; signature: string }[];
  failed: { near_account: string; error: string }[];
};

// Pays each ready holder once from fliq's own Solana USDC. The vault lets only the holder withdraw, so nothing on
// NEAR is debited here; see the PR for that decision.
export async function runMigration(input: {
  db: PrismaClient;
  view: ViewBalance;
  planText: string;
  executeHash: string | null;
  pay: (address: string, units: bigint, memo: string) => Promise<string>;
}): Promise<RunResult> {
  const { db, planText } = input;
  const planHash = sha256(planText);
  const plan = JSON.parse(planText) as Plan;
  if (!Array.isArray(plan.holders)) throw new Error("The plan has no holders list.");
  const now = await planHolders(db, input.view);
  const diff = differences(plan.holders, now);
  if (diff.length > 0) throw new Error(`The plan no longer matches. Make a new plan.\n${diff.join("\n")}`);
  if (totalOf(now).toString() !== plan.total_units)
    throw new Error("The plan's total does not match its holders.");
  if (input.executeHash !== null && input.executeHash !== planHash)
    throw new Error(`--execute needs this plan's sha256, ${planHash}.`);

  // Reading every vault balance takes minutes, and Railway's proxy drops a connection left idle that long.
  await db.$disconnect();
  await db.$connect();
  // Any row means this user is taken, by an earlier run or by the autopay (apps/api/src/vault-autopay.ts).
  const done = await db.vaultMigrationPayment.findMany({
    select: { userId: true, signature: true, status: true },
  });
  const paidBefore = new Map(done.map((row) => [row.userId, row]));
  const result: RunResult = {
    plan_sha256: planHash,
    mode: input.executeHash === null ? "dry run" : "execute",
    to_pay: [],
    skipped: [],
    paid: [],
    failed: [],
  };
  for (const row of now) {
    if (row.status !== "ready") {
      result.skipped.push({ near_account: row.near_account, reason: row.status });
      continue;
    }
    if (paidBefore.has(row.user_id)) {
      const taken = paidBefore.get(row.user_id);
      result.skipped.push({
        near_account: row.near_account,
        reason:
          taken?.status === "paid" && taken.signature
            ? `already paid in ${taken.signature}`
            : taken?.status === "check" || taken?.status === "sending"
              ? "a payment was started and not confirmed; check it by hand"
              : `held by the autopay (${taken?.status})`,
      });
      continue;
    }
    result.to_pay.push({
      near_account: row.near_account,
      address: row.solana_address as string,
      units: row.send_units,
    });
  }
  if (result.mode === "dry run") return result;

  for (const item of result.to_pay) {
    const row = now.find((holder) => holder.near_account === item.near_account) as Row;
    // The row is written before the transfer, so a crash between the two can never lead to paying twice.
    await db.vaultMigrationPayment.create({
      data: { userId: row.user_id, address: item.address, units: BigInt(item.units), planHash },
    });
    try {
      const signature = await input.pay(
        item.address,
        BigInt(item.units),
        `fliq vault migration ${planHash.slice(0, 12)}`,
      );
      await db.vaultMigrationPayment.update({
        where: { userId: row.user_id },
        data: { signature, status: "paid", paidAt: new Date() },
      });
      result.paid.push({ near_account: item.near_account, signature });
    } catch (error) {
      result.failed.push({ near_account: item.near_account, error: (error as Error).message });
    }
  }
  return result;
}

// Before the phase 2 migration is deployed there is no wallet table, which reads as nobody having a wallet yet.
async function solanaWallets(db: PrismaClient) {
  try {
    return await db.$transaction(async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      return tx.solanaWallet.findMany({ select: { userId: true, address: true, usdcAccountReady: true } });
    });
  } catch (error) {
    if ((error as { code?: string }).code === "P2021") return [];
    throw error;
  }
}

function statusOf(
  available: bigint,
  reserved: bigint,
  wallet: unknown,
): Row["status"] {
  if (reserved > 0n) return "has reserved funds";
  if (available === 0n) return "nothing to move";
  if (!wallet) return "no wallet yet";
  // A wallet without a USDC account is still paid: the treasury opens the account in the same transfer.
  return "ready";
}

// The public NEAR RPC answers 429 to a burst of views, so each holder is read with a pause and a few retries.
export function pacedView(view: (account: string) => Promise<unknown>): ViewBalance {
  return async (account) => {
    for (let attempt = 1; ; attempt += 1) {
      // Public NEAR RPCs answer 429 for a while once limited, so later tries wait up to 10 seconds.
      await new Promise((resolve) => setTimeout(resolve, attempt === 1 ? 300 : Math.min(10_000, 1_000 * 2 ** attempt)));
      try {
        return (await view(account)) as Record<string, unknown> | null;
      } catch (error) {
        if (attempt >= 8) throw error;
      }
    }
  };
}
