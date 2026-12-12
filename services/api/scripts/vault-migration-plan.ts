import { writeFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { createNearRpc } from "../packages/chains/near/index.js";
import { pacedView, planHolders, totalOf } from "./vault-migration.js";

// Plans moving each vault holder's dollars to their Solana wallet (docs/adr/0002, decision D-a). Read only: the
// database is read in a READ ONLY transaction and the vault is only viewed. Nothing is signed or sent; the plan is
// carried out by vault-migration-run.ts once Frank confirms it.
// Usage: tsx --env-file=.env scripts/vault-migration-plan.ts <plan.json>

const need = (name: string): string => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

async function main() {
  const out = process.argv[2];
  if (!out) throw new Error("Usage: vault-migration-plan.ts <plan.json>");
  const rpc = createNearRpc({ url: need("NEAR_RPC_URL") });
  const vaultId = need("VAULT_ACCOUNT");
  const db = new PrismaClient();
  try {
    const rows = await planHolders(
      db,
      pacedView((account) => rpc.callView(vaultId, "get_balance", { account_id: account })),
    );
    const total = totalOf(rows);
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

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
