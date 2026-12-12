import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { createNearRpc } from "../packages/chains/near/index.js";
import { createWalletService, walletConfigFrom } from "../packages/wallet/index.js";
import { pacedView, runMigration, type Plan } from "./vault-migration.js";

// Carries out a plan from vault-migration-plan.ts. It recomputes the plan and refuses if anything differs. Without
// --execute it is a dry run that prints what it would pay. Paying needs --execute followed by the plan file's
// sha256, which the dry run prints, so only the exact plan that was read can move money.
// Usage: tsx --env-file=.env scripts/vault-migration-run.ts <plan.json> [--execute <sha256>]

const need = (name: string): string => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

function args(argv: string[]) {
  const [file, flag, hash, ...rest] = argv;
  if (!file || rest.length > 0)
    throw new Error("Usage: vault-migration-run.ts <plan.json> [--execute <sha256>]");
  if (flag === undefined) return { file, executeHash: null };
  if (flag !== "--execute" || !hash || !/^[0-9a-f]{64}$/.test(hash))
    throw new Error("--execute must be followed by the plan's sha256.");
  return { file, executeHash: hash };
}

async function main() {
  const { file, executeHash } = args(process.argv.slice(2));
  const planText = readFileSync(file, "utf8");
  const plan = JSON.parse(planText) as Plan;
  const vaultId = need("VAULT_ACCOUNT");
  if (plan.vault !== vaultId) throw new Error(`The plan is for ${plan.vault}, not ${vaultId}.`);
  const rpc = createNearRpc({ url: need("NEAR_RPC_URL") });
  const walletConfig = walletConfigFrom(process.env, executeHash !== null);
  if (executeHash !== null && !walletConfig?.feePayerKey)
    throw new Error("FLIQ_SOLANA_FEE_PAYER_KEY is not set.");
  const wallets = walletConfig ? createWalletService(walletConfig) : null;
  const db = new PrismaClient();
  try {
    const result = await runMigration({
      db,
      view: pacedView((account) => rpc.callView(vaultId, "get_balance", { account_id: account })),
      planText,
      executeHash,
      pay: (address, units, memo) => {
        if (!wallets) throw new Error("Paying needs --execute.");
        return wallets.treasurySend(address, units, memo);
      },
    });
    console.log(JSON.stringify(result, null, 2));
    if (result.mode === "dry run")
      console.log(`Dry run. To pay, run again with --execute ${result.plan_sha256}`);
    if (result.failed.length > 0) process.exitCode = 1;
  } finally {
    await db.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error((error as Error).message);
  process.exitCode = 1;
});
