import { randomBytes } from "node:crypto";
import { Prisma, type VaultMigrationPayment } from "@prisma/client";
import { SolanaError, USDC_DECIMALS, type WalletService } from "../../../packages/wallet/index.js";
import type { Db, Unit } from "./db.js";
import { formatUnits } from "./deposits.js";

// Pays each old vault holder's available dollars to their Solana wallet from fliq's treasury (the fee payer's USDC),
// once, as soon as they have a wallet. It shares vault_migration_payments with the hand-run migration
// (scripts/vault-migration.ts): one row per user, keyed by user id, so whichever runs first is the only one that pays.
//
// A row's status says what may happen next:
//   claiming  one worker holds the row (its claim token) and has not signed anything yet
//   sending   a signed transfer is stored (signature, wire, last valid block height) and may be on chain
//   paid      Solana confirmed the transfer; nothing ever pays this user again
//   check     the hand run started a payment and never stored a signature: a person checks it, nothing retries it
//   large     above the autopay limit, nothing was sent: a person pays by hand. The user can still move it themselves
//   waiting   nothing was sent: the treasury was short, funds were reserved, or a send never landed. Tried again later
//   empty     nothing to move when last read
//   self      the user started moving the old balance themselves; autopay stays away until held_until
//
// The signature is stored before the transfer is sent, so a crash at any point leaves a row that says where it got to.
// A sending row is settled by its signature (and the per-user memo) before anything else happens to it.

export type VaultView = (account: string) => Promise<{ available: bigint; reserved: bigint }>;

export type AutopayWallets = Pick<
  WalletService,
  "signTreasurySend" | "treasuryBalance" | "findTreasuryMemo" | "broadcast" | "signatureState"
>;

export type AutopayDeps = {
  unit: Unit;
  wallets: AutopayWallets;
  view: VaultView;
  // FLIQ_VAULT_AUTOPAY. Off means nothing is claimed, signed or sent.
  enabled: () => boolean;
  alert: (message: string) => void;
  now?: () => Date;
  // Only people who held vault dollars before the move to Solana. A newer account could put dust in the vault and
  // have fliq's fee payer open a USDC account for it, over and over.
  holdersBefore?: Date;
  // A payout above this goes to a person to check instead. The whole migration was $7.58 (18 Dec).
  maxUnits?: bigint;
  // How long to wait for Solana after sending before leaving it to the sweep.
  settleChecks?: number;
  settleCheckMs?: number;
};

export type PayOutcome =
  | "off"
  | "not a holder"
  | "busy"
  | "paid"
  | "sending"
  | "waiting"
  | "empty"
  | "check"
  | "large"
  | "self";

export const AUTOPAY_PLAN = "autopay";
// The day FLIQ_SOLANA_WALLETS went on in production (LOG.md, 14 Dec 17:42 UTC), with a day's margin.
export const HOLDERS_BEFORE = new Date("2026-12-15T00:00:00Z");
export const MAX_AUTOPAY_UNITS = 100_000_000n; // $100
// A claim not turned into a stored signature within this time belongs to a worker that died; nothing was sent for it.
const CLAIM_STALE_MS = 5 * 60_000;
// How long a user's own move of the old balance keeps autopay away. NEAR settles in seconds.
export const SELF_HOLD_MS = 15 * 60_000;
// Statuses that mean money left, or may have left, for this user.
export const MOVED = ["sending", "paid", "check"] as const;

export const memoFor = (userId: string) => `fliq vault move ${userId}`;

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

export function createVaultAutopay(deps: AutopayDeps) {
  const now = deps.now ?? (() => new Date());
  const holdersBefore = deps.holdersBefore ?? HOLDERS_BEFORE;
  const maxUnits = deps.maxUnits ?? MAX_AUTOPAY_UNITS;
  const settleChecks = deps.settleChecks ?? 10;
  const settleCheckMs = deps.settleCheckMs ?? 1_500;
  const { unit, wallets } = deps;

  const holder = (userId: string) =>
    unit(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { nearAccount: true, createdAt: true },
      });
      const wallet = await tx.solanaWallet.findUnique({ where: { userId }, select: { address: true } });
      if (!user?.nearAccount || !wallet || user.createdAt >= holdersBefore) return null;
      return { nearAccount: user.nearAccount, address: wallet.address };
    });

  // Takes the row for this worker. Exactly one caller can win: the insert is guarded by the primary key and every
  // takeover by a conditional update on the status and time the caller read.
  async function claim(userId: string, address: string): Promise<{ token: string } | PayOutcome> {
    const token = randomBytes(12).toString("hex");
    const at = now();
    const row = await unit((tx) => tx.vaultMigrationPayment.findUnique({ where: { userId } }));
    if (!row) {
      try {
        await unit((tx) =>
          tx.vaultMigrationPayment.create({
            data: {
              userId,
              address,
              units: 0n,
              planHash: AUTOPAY_PLAN,
              status: "claiming",
              claim: token,
              memo: memoFor(userId),
              updatedAt: at,
            },
          }),
        );
        return { token };
      } catch (error) {
        if (isUniqueViolation(error)) return "busy";
        throw error;
      }
    }
    const free =
      row.status === "waiting" ||
      row.status === "empty" ||
      (row.status === "self" && (row.heldUntil?.getTime() ?? 0) <= at.getTime()) ||
      (row.status === "claiming" && at.getTime() - row.updatedAt.getTime() > CLAIM_STALE_MS);
    if (!free) {
      if (row.status === "paid" || row.status === "check" || row.status === "large" || row.status === "self")
        return row.status;
      return "busy";
    }
    const taken = await unit((tx) =>
      tx.vaultMigrationPayment.updateMany({
        where: { userId, status: row.status, updatedAt: row.updatedAt },
        data: { status: "claiming", claim: token, address, memo: memoFor(userId), updatedAt: at },
      }),
    );
    return taken.count === 1 ? { token } : "busy";
  }

  // Moves a claimed row on, only while this worker still holds it.
  const release = (userId: string, token: string, data: Prisma.VaultMigrationPaymentUpdateManyMutationInput) =>
    unit((tx) =>
      tx.vaultMigrationPayment.updateMany({
        where: { userId, status: "claiming", claim: token },
        data: { ...data, updatedAt: now() },
      }),
    );

  let shortAlerted = 0;
  async function payUser(userId: string): Promise<PayOutcome> {
    if (!deps.enabled()) return "off";
    const who = await holder(userId);
    if (!who) return "not a holder";
    const existing = await unit((tx) => tx.vaultMigrationPayment.findUnique({ where: { userId } }));
    if (existing?.status === "sending") return settle(existing);
    const claimed = await claim(userId, who.address);
    if (typeof claimed === "string") return claimed;
    const { token } = claimed;
    try {
      // The amount is read from the vault now, never from a plan, with the same rules as planHolders.
      const balance = await deps.view(who.nearAccount);
      if (balance.reserved > 0n) {
        await release(userId, token, { status: "waiting", error: "has reserved funds" });
        return "waiting";
      }
      if (balance.available <= 0n) {
        await release(userId, token, { status: "empty", units: 0n, error: null });
        return "empty";
      }
      const units = balance.available;
      if (units > maxUnits) {
        await release(userId, token, { status: "large", units: 0n, error: "above the autopay limit" });
        deps.alert(`[vault autopay] ${who.nearAccount} holds ${formatUnits(units, USDC_DECIMALS)} USDC, above the limit. Pay by hand.`);
        return "large";
      }
      const treasury = await wallets.treasuryBalance();
      if (treasury < units) {
        await release(userId, token, { status: "waiting", units, error: "treasury short" });
        if (now().getTime() - shortAlerted > 6 * 60 * 60_000) {
          shortAlerted = now().getTime();
          deps.alert(
            `[vault autopay] treasury is low: ${formatUnits(treasury, USDC_DECIMALS)} USDC, ${who.nearAccount} needs ${formatUnits(units, USDC_DECIMALS)}. Top it up.`,
          );
        }
        return "waiting";
      }
      const signed = await wallets.signTreasurySend(who.address, units, memoFor(userId));
      const stored = await release(userId, token, {
        status: "sending",
        units,
        signature: signed.signature,
        wire: signed.wire,
        lastValidBlockHeight: signed.lastValidBlockHeight,
        error: null,
      });
      // Someone took the row over: this transfer was never sent and never will be.
      if (stored.count !== 1) return "busy";
      try {
        await wallets.broadcast(signed.wire);
      } catch (error) {
        // An RPC that answered with an error, or a blockhash it does not know, means Solana never ran it. No answer
        // means it may have: the row stays sending and is settled by its signature.
        if (error instanceof SolanaError && (error.code === "rejected" || error.code === "expired")) {
          await unit((tx) =>
            tx.vaultMigrationPayment.updateMany({
              where: { userId, status: "sending", signature: signed.signature },
              data: { status: "waiting", error: error.message.slice(0, 200), updatedAt: now() },
            }),
          );
          return "waiting";
        }
        return "sending";
      }
      for (let attempt = 0; attempt < settleChecks; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, settleCheckMs));
        const row = await unit((tx) => tx.vaultMigrationPayment.findUnique({ where: { userId } }));
        if (!row || row.status !== "sending") return (row?.status as PayOutcome) ?? "busy";
        const outcome = await settle(row);
        if (outcome !== "sending") return outcome;
      }
      return "sending";
    } catch (error) {
      // Nothing was stored as sending, so nothing was sent: the claim is handed back for the next try.
      await release(userId, token, { status: "waiting", error: (error as Error).message.slice(0, 200) }).catch(
        () => undefined,
      );
      throw error;
    }
  }

  // Settles a stored transfer by its signature, and by the memo, before it may ever be tried again.
  async function settle(row: VaultMigrationPayment): Promise<PayOutcome> {
    if (row.status !== "sending" || !row.signature || row.lastValidBlockHeight === null) return "check";
    const state = await wallets.signatureState(row.signature, row.lastValidBlockHeight);
    const mark = (data: Prisma.VaultMigrationPaymentUpdateManyMutationInput) =>
      unit((tx) =>
        tx.vaultMigrationPayment.updateMany({
          where: { userId: row.userId, status: "sending", signature: row.signature },
          data: { ...data, updatedAt: now() },
        }),
      );
    if (state.state === "confirmed") {
      await mark({ status: "paid", paidAt: now(), error: null });
      return "paid";
    }
    if (state.state === "pending") {
      // The same signed bytes again: Solana runs one signature once, so this can never pay twice.
      if (row.wire) await wallets.broadcast(row.wire).catch(() => undefined);
      return "sending";
    }
    // It failed on chain or expired unseen. Any earlier transfer with this user's memo that did land counts as paid.
    const landed = await wallets.findTreasuryMemo(row.memo ?? memoFor(row.userId));
    if (landed) {
      await mark({ status: "paid", signature: landed, paidAt: now(), error: null });
      return "paid";
    }
    await mark({ status: "waiting", error: state.error ?? "did not land" });
    return "waiting";
  }

  // The backup to the trigger at wallet creation: settles every stored transfer, then pays anyone who now has a wallet.
  async function sweep(limit = 50): Promise<Record<PayOutcome, number>> {
    const counts = {} as Record<PayOutcome, number>;
    const count = (outcome: PayOutcome) => (counts[outcome] = (counts[outcome] ?? 0) + 1);
    if (!deps.enabled()) return counts;
    const sending = await unit((tx) =>
      tx.vaultMigrationPayment.findMany({ where: { status: "sending" }, take: limit }),
    );
    for (const row of sending) count(await settle(row).catch(() => "sending" as const));
    const candidates = await unit((tx) => candidatesOf(tx, holdersBefore, now(), limit));
    for (const userId of candidates) {
      count(
        await payUser(userId).catch((error: Error) => {
          console.error(`[vault autopay] ${userId}: ${error.message}`);
          return "waiting" as const;
        }),
      );
    }
    return counts;
  }

  return { payUser, sweep, settle };
}

export type VaultAutopay = ReturnType<typeof createVaultAutopay>;


// Holders with a wallet and no row, or a row that may be tried again. Empty rows are not read again on every sweep:
// money cannot reach an upgraded holder's vault (#403), and the user can still move anything left themselves.
async function candidatesOf(tx: Db, before: Date, at: Date, limit: number): Promise<string[]> {
  const staleClaim = new Date(at.getTime() - CLAIM_STALE_MS);
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT u.id FROM auth.users u
    JOIN core.solana_wallets w ON w.user_id = u.id
    LEFT JOIN core.vault_migration_payments p ON p.user_id = u.id
    WHERE u.near_account IS NOT NULL AND u.created_at < ${before}
      AND (p.user_id IS NULL OR p.status = 'waiting'
        OR (p.status = 'self' AND p.held_until <= ${at})
        OR (p.status = 'claiming' AND p.updated_at < ${staleClaim}))
    ORDER BY u.created_at ASC
    LIMIT ${limit}`;
  return rows.map((row) => row.id);

}

// The user is moving their old balance themselves through the relay (the old-balance card, or an older app). Refused
// once autopay has paid or may have paid; otherwise autopay is kept away while the move settles on NEAR.
export async function holdForOwnMove(

  unit: Unit,
  userId: string,
  at: Date,
): Promise<"held" | "moved" | "busy"> {
  const wallet = await unit((tx) => tx.solanaWallet.findUnique({ where: { userId }, select: { address: true } }));
  if (!wallet) return "held";
  const heldUntil = new Date(at.getTime() + SELF_HOLD_MS);
  for (let attempt = 0; attempt < 2; attempt++) {
    const row = await unit((tx) => tx.vaultMigrationPayment.findUnique({ where: { userId } }));
    if (row && (MOVED as readonly string[]).includes(row.status)) return "moved";
    if (row?.status === "claiming") return "busy";
    if (!row) {
      try {
        await unit((tx) =>
          tx.vaultMigrationPayment.create({
            data: {
              userId,
              address: wallet.address,
              units: 0n,
              planHash: "self",
              status: "self",
              heldUntil,
              updatedAt: at,
            },
          }),
        );
        return "held";
      } catch (error) {
        if (isUniqueViolation(error)) continue;
        throw error;
      }
    }

    const taken = await unit((tx) =>
      tx.vaultMigrationPayment.updateMany({
        where: { userId, status: row.status, updatedAt: row.updatedAt },
        data: { status: "self", heldUntil, updatedAt: at },
      }),
    );
    if (taken.count === 1) return "held";
  }
  return "busy";
}

// What autopay has moved, or may have moved, for this user: subtracted from the old balance the app shows.
export async function movedUnits(tx: Db, userId: string): Promise<bigint> {
  const row = await tx.vaultMigrationPayment.findUnique({ where: { userId } });
  return row && (MOVED as readonly string[]).includes(row.status) ? row.units : 0n;
}
