import type { NearRpc } from "../../../packages/chains/near/index.js";
import type { VaultClient } from "../../../packages/chains/vault/index.js";
import { vaultMirror } from "../../../packages/ledger/post.js";
import { formatTokenAmount } from "./dashboard.js";
import type { Unit } from "./db.js";
import { notFound } from "./errors.js";
import { movedUnits } from "./vault-autopay.js";

export async function vaultInboxBalance(
  unit: Unit,
  nearRpc: NearRpc | null | undefined,
  usdcContract: string,
  userId: string,
) {
  const user = await unit((tx) =>
    tx.user.findUnique({ where: { id: userId }, select: { nearAccount: true } }),
  );
  if (!user?.nearAccount) throw notFound("Claim a fliq name to get a vault.");
  if (!nearRpc) return { usdc: "0.00", usdc_contract: usdcContract };
  const result = await nearRpc.callView(usdcContract, "ft_balance_of", { account_id: user.nearAccount });
  const units = typeof result === "string" && /^\d+$/.test(result) ? BigInt(result) : 0n;
  return { usdc: formatTokenAmount(units), usdc_contract: usdcContract };
}

// The chain is authoritative for vault funds. The ledger mirror is checked against it and the answer says if they agree.
export async function vaultBalance(unit: Unit, vault: VaultClient, userId: string) {
  const user = await unit((tx) =>
    tx.user.findUnique({ where: { id: userId }, select: { nearAccount: true } }),
  );
  if (!user?.nearAccount) throw notFound("Claim a fliq name to get a vault.");
  const chain = await vault.getBalance(user.nearAccount);
  const mirror = await unit((tx) => vaultMirror(tx, user.nearAccount as string, "USDC"));
  // fliq paid the old balance to the dollar wallet from its own USDC and the vault still holds it: it is not the user's
  // to move again, so the app must not offer it.
  const moved = await unit((tx) => movedUnits(tx, userId));
  const available = chain.available > moved ? chain.available - moved : 0n;
  return {
    account: user.nearAccount,
    available: formatTokenAmount(available),
    reserved: formatTokenAmount(chain.reserved),
    total: formatTokenAmount(moved === 0n ? chain.total : available + chain.reserved),
    in_sync: chain.available === mirror.available && chain.reserved === mirror.reserved,
  };
}
