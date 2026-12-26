import type { WalletSend } from "./wallet-api";

// Money from before the dollar account, moved the way the iPhone does (MoveOldBalanceModel): quote a send to the
// user's own dollar account, take the money out of the vault, then hand it to the quote's deposit address.

const UNITS_PER_CENT = 10_000n;
const QUOTE_MARGIN_MS = 60_000;
const FOLLOW_TRIES = 40;
const FOLLOW_EVERY_MS = 3_000;

// `loose` is money already out of the vault: a move that stopped halfway, or one that was sent back.
export type OldFunds = { vault: bigint; loose: bigint; contract: string };
export type MoveResult = { state: "done" | "moving"; usd: string };

export type MoveDeps = {
  funds(): Promise<OldFunds>;
  minimum(): Promise<bigint | null>;
  limitLeft(): Promise<bigint | null>;
  quote(usd: string): Promise<WalletSend>;
  withdraw(units: bigint): Promise<void>;
  transfer(contract: string, to: string, units: bigint): Promise<void>;
  status(sendId: string): Promise<WalletSend>;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
};

export class OldBalanceError extends Error {}

export function movableUnits(funds: Pick<OldFunds, "vault" | "loose">) {
  const total = funds.vault + funds.loose;
  return total - (total % UNITS_PER_CENT);
}

export function usdOf(units: bigint) {
  const cents = units / UNITS_PER_CENT;
  return `${cents / 100n}.${(cents % 100n).toString().padStart(2, "0")}`;
}

async function follow(send: WalletSend, deps: MoveDeps): Promise<MoveResult> {
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 0; attempt < FOLLOW_TRIES; attempt += 1) {
    await wait(FOLLOW_EVERY_MS);
    const latest = await deps.status(send.send_id).catch(() => null);
    if (latest?.state === "delivered") return { state: "done", usd: latest.receives };
    if (latest?.state === "refunded" || latest?.state === "failed")
      throw new OldBalanceError("It didn't go through, so the money came back to your old balance. Try again.");
  }
  return { state: "moving", usd: send.receives };
}

export async function moveOldBalance(deps: MoveDeps): Promise<MoveResult> {
  const now = deps.now ?? Date.now;
  const [funds, minimum, limitLeft] = await Promise.all([deps.funds(), deps.minimum(), deps.limitLeft()]);
  const units = movableUnits(funds);
  if (minimum === null)
    throw new OldBalanceError("Moving it isn't available right now. Your money is safe. Try again in a few minutes.");
  if (units < minimum) throw new OldBalanceError("There is nothing left to move. Check your balance in a minute.");
  if (limitLeft !== null && units > limitLeft)
    throw new OldBalanceError(
      `Moving it counts toward your daily limit, and $${usdOf(limitLeft)} of that is left. Raise the limit in Account, or try again tomorrow.`,
    );

  const send = await deps.quote(usdOf(units));
  if (send.deposit.memo)
    throw new OldBalanceError("Moving it isn't available right now. Your money is safe. Try again in a few minutes.");
  if (units > funds.loose) await deps.withdraw(units - funds.loose);
  // A passkey prompt can sit open for minutes. The money stays loose, so the next try starts from here.
  if (Date.parse(send.deposit.expires_at) - now() < QUOTE_MARGIN_MS)
    throw new OldBalanceError("That took too long, so we stopped. Your money is safe. Try again.");
  await deps.transfer(funds.contract, send.deposit.address, units);
  return follow(send, deps);
}
