import { writeFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { createNearRpc } from "../packages/chains/near/index.js";

// Plans moving each vault holder's dollars to their Solana wallet (docs/adr/0002, decision D-a). Read only: the
// database is read in a READ ONLY transaction and the vault is only viewed. Nothing is signed or sent, and there is
// no step that executes the plan; Frank confirms the plan first.
// Usage: tsx --env-file=.env scripts/vault-migration-plan.ts <plan.json>

const need = (name: string): string => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

const units = (value: unknown): bigint =>
  typeof value === "string" && /^\d+$/.test(value) ? BigInt(value) : 0n;

type Row = {
  user_id: string;
  near_account: string;
  available_units: string;
  reserved_units: string;
  solana_address: string | null;
  send_units: string;
  status: "ready" | "no wallet yet" | "wallet cannot receive yet" | "nothing to move" | "has reserved funds";
};

async function main() {
  const out = process.argv[2];
  if (!out) throw new Error("Usage: vault-migration-plan.ts <plan.json>");
  const rpc = createNearRpc({ url: need("NEAR_RPC_URL") });
  const vaultId = need("VAULT_ACCOUNT");
  const db = new PrismaClient();
  try {
    const users = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      return tx.user.findMany({
        where: { nearAccount: { not: null } },
        select: { id: true, nearAccount: true },
        orderBy: { createdAt: "asc" },
      });
    });
    const wallets = await solanaWallets(db);
    const holders = users.map((user) => ({
      ...user,
      wallet: wallets.find((wallet) => wallet.userId === user.id) ?? null,
    }));

    const rows: Row[] = [];
    for (const holder of holders) {
      const account = holder.nearAccount as string;
      const balance = await viewBalance(() => rpc.callView(vaultId, "get_balance", { account_id: account }));
      const available = units(balance?.available);
      const reserved = units(balance?.reserved);
      if (available === 0n && reserved === 0n) continue;
      rows.push({
        user_id: holder.id,
        near_account: account,
        available_units: available.toString(),
        reserved_units: reserved.toString(),
        solana_address: holder.wallet?.address ?? null,
        send_units: available.toString(),
        status: statusOf(available, reserved, holder.wallet),
      });
    }

    const total = rows.reduce((sum, row) => sum + BigInt(row.available_units), 0n);
    writeFileSync(
      out,
      JSON.stringify(
        {
          generated_at: new Date().toISOString(),
          vault: vaultId,
          total_units: total.toString(),
          holders: rows,
        },
        null,
        2,
      ),
    );
    console.log(`${rows.length} holders with funds, ${total} USDC units available. Plan written to ${out}.`);
  } finally {
    await db.$disconnect();
  }
}

// The public NEAR RPC answers 429 to a burst of views, so each holder is read with a pause and a few retries.
async function viewBalance(view: () => Promise<unknown>): Promise<Record<string, unknown> | null> {
  for (let attempt = 1; ; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
    try {
      return (await view()) as Record<string, unknown> | null;
    } catch (error) {
      if (attempt >= 5) throw error;
    }
  }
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
  wallet: { usdcAccountReady: boolean } | null,
): Row["status"] {
  if (reserved > 0n) return "has reserved funds";
  if (available === 0n) return "nothing to move";
  if (!wallet) return "no wallet yet";
  return wallet.usdcAccountReady ? "ready" : "wallet cannot receive yet";
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
