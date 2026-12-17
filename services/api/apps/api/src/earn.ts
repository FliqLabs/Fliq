import type { SolanaWallet } from "@prisma/client";
import { newId } from "../../../packages/db/src/ids.js";
import {
  createJupiterVenue,
  createKaminoVenue,
  prepareEarnMove,
  type EarnProductId,
  type EarnVenue,
} from "../../../packages/wallet/earn.js";
import { USDC_DECIMALS, type WalletService } from "../../../packages/wallet/index.js";
import type { SolanaRpc } from "../../../packages/wallet/solana.js";
import { SIGN_TX_TYPE } from "../../../packages/wallet/turnkey.js";
import type { Config } from "./config.js";
import { flag } from "./config.js";
import type { Db, Unit } from "./db.js";
import { formatUnits, parseUnits } from "./deposits.js";
import { ApiError, forbidden, invalidRequest, notFound } from "./errors.js";
import { fullName } from "./people.js";
import { call } from "./solana-wallet.js";

// Earn: dollars lent to a Solana lending protocol (Kamino or Jupiter Lend) from the user's own wallet, and taken back
// whenever they like. A move is drafted here as a SolanaSend of kind earn_in or earn_out, so it is approved and
// followed exactly like a send: POST /sends/{id}/approve, then GET /money/sends/{id}. No daily limit applies to it,
// since the dollars stay the user's.

export const EARN_KINDS = ["earn_in", "earn_out"] as const;

// FLIQ_EARN=on opens Earn to everyone. Until then FLIQ_EARN_NAMES (comma-separated fliq names) lets the team try it.
export type EarnAccess = { everyone: boolean; names: string[] };
export function earnAccessFrom(env: NodeJS.ProcessEnv): EarnAccess {
  return {
    everyone: flag(env.FLIQ_EARN),
    names: (env.FLIQ_EARN_NAMES ?? "")
      .split(",")
      .map((name) => name.trim().toLowerCase())
      .filter(Boolean),
  };
}

const PRODUCT_TEXT: Record<EarnProductId, string> = {
  kamino: "Lent on Kamino, Solana's largest lending market. Take it out anytime.",
  jupiter: "Lent on Jupiter Lend. Take it out anytime.",
};
// Positions grow by fractions of a cent; people see whole cents, rounded down.
const dollars = (units: bigint) => formatUnits(units - (units % 10_000n), USDC_DECIMALS);
const percent = (rate: number) => (Math.round(rate * 10_000) / 10_000).toFixed(4);

export type EarnDeps = {
  config: Config;
  wallets: WalletService;
  rpc: SolanaRpc;
  access: EarnAccess;
  venues?: EarnVenue[];
  jupiterApiKey?: string;
  now?: () => Date;
};

export type Earn = ReturnType<typeof createEarn>;

export function createEarn({ config, wallets, rpc, access, venues, jupiterApiKey, now = () => new Date() }: EarnDeps) {
  const products =
    venues ?? [createKaminoVenue({ rpc }), createJupiterVenue({ rpc, ...(jupiterApiKey ? { jupiterApiKey } : {}) })];
  const venueOf = (id: unknown) => {
    const venue = products.find((item) => item.id === id);
    if (!venue) throw invalidRequest(`product must be one of ${products.map((item) => item.id).join(", ")}.`);
    return venue;
  };

  async function allowed(tx: Db, userId: string): Promise<boolean> {
    if (access.everyone) return true;
    if (!access.names.length) return false;
    const user = await tx.user.findUnique({ where: { id: userId }, select: { nearAccount: true } });
    return !!user && access.names.some((name) => fullName(name, config) === user.nearAccount);
  }

  async function walletOf(tx: Db, userId: string): Promise<SolanaWallet> {
    const row = await tx.solanaWallet.findUnique({ where: { userId } });
    if (!row) throw notFound("This account has no wallet yet.");
    return row;
  }

  // Dollars put in minus dollars taken out, per product, from moves that landed. What is above it was earned.
  async function netIn(tx: Db, userId: string): Promise<Map<string, bigint>> {
    const rows = await tx.solanaSend.findMany({
      where: { userId, kind: { in: [...EARN_KINDS] }, state: "confirmed" },
      select: { kind: true, toAddress: true, units: true },
    });
    const net = new Map<string, bigint>();
    for (const row of rows)
      net.set(row.toAddress, (net.get(row.toAddress) ?? 0n) + (row.kind === "earn_in" ? row.units : -row.units));
    return net;
  }

  // A rate or position that cannot be read leaves that product out rather than failing the whole screen.
  async function readProduct(venue: EarnVenue, owner: string | null) {
    const [rate, position] = await Promise.all([
      venue.rate().catch(() => null),
      owner ? venue.position(owner).catch(() => null) : Promise.resolve(0n),
    ]);
    return { venue, rate, position };
  }

  return {
    async overview(unit: Unit, userId: string) {
      const { wallet, open, net } = await unit(async (tx) => ({
        wallet: await tx.solanaWallet.findUnique({ where: { userId } }),
        open: await allowed(tx, userId),
        net: await netIn(tx, userId),
      }));
      const read = await Promise.all(products.map((venue) => readProduct(venue, wallet?.address ?? null)));
      let balance = 0n;
      let earned = 0n;
      let weighted = 0;
      const list = read
        .filter((item) => item.rate !== null)
        .map(({ venue, rate, position }) => {
          const held = position ?? 0n;
          const gain = held - (net.get(venue.id) ?? 0n);
          balance += held;
          if (gain > 0n) earned += gain;
          weighted += Number(held) * rate!.total;
          return {
            id: venue.id,
            name: venue.name,
            description: PRODUCT_TEXT[venue.id],
            apy: percent(rate!.total),
            supply_apy: percent(rate!.supply),
            rewards_apy: percent(rate!.rewards),
            balance_usd: dollars(held),
            // False when the position could not be read just now; the client keeps the last value it had.
            balance_known: position !== null,
          };
        })
        .sort((a, b) => Number(b.apy) - Number(a.apy));
      const apy = balance > 0n ? weighted / Number(balance) : 0;
      return {
        enabled: open && !!wallet && wallets.paysFees(),
        balance_usd: dollars(balance),
        earned_usd: dollars(earned),
        apy: percent(apy),
        // What the balance earns in a day at today's rates. Rates change, so it is an estimate.
        per_day_usd: dollars(BigInt(Math.floor((Number(balance) * apy) / 365))),
        products: list,
      };
    },

    async draft(unit: Unit, userId: string, input: { product?: unknown; direction?: unknown; usd?: unknown; all?: unknown }) {
      const venue = venueOf(input.product);
      const direction = input.direction;
      if (direction !== "in" && direction !== "out") throw invalidRequest('direction must be "in" or "out".');
      const all = direction === "out" && input.all === true;
      const units = all ? null : typeof input.usd === "string" ? parseUnits(input.usd, USDC_DECIMALS) : null;
      if (!all && (units === null || units <= 0n))
        throw invalidRequest('usd must be a dollar amount such as "10.00".');
      const { wallet, open } = await unit(async (tx) => ({
        wallet: await walletOf(tx, userId),
        open: await allowed(tx, userId),
      }));
      if (!open) throw forbidden("Earn is not open yet.");
      const feePayer = await wallets.feePayerAddress();
      if (!feePayer) throw new ApiError(503, "route_unavailable", "Earn is not available right now.");
      const target = { address: wallet.address } as Parameters<WalletService["getBalance"]>[0];
      if (direction === "in") {
        const balance = await call(() => wallets.getBalance(target));
        if (balance < units!) throw new ApiError(422, "insufficient_balance", `You have $${dollars(balance)}.`);
      }
      const held = direction === "out" ? await call(() => venue.position(wallet.address)) : 0n;
      if (direction === "out" && held <= 0n) throw new ApiError(422, "insufficient_balance", `Nothing is in ${venue.name}.`);
      // Asking for all of it, or for a cent short of all of it, takes everything out so no dust is left.
      if (direction === "out" && !all && units! > held + 10_000n)
        throw new ApiError(422, "insufficient_balance", `You have $${dollars(held)} in ${venue.name}.`);
      const everything = direction === "out" && (all || units! >= held - 10_000n);
      const moved = direction === "out" ? (everything ? held : units!) : units!;
      const prepared = await call(() =>
        prepareEarnMove(rpc, venue, {
          owner: wallet.address,
          feePayer,
          direction,
          units: everything ? "all" : moved,
        }),
      );
      const body = JSON.stringify({
        type: SIGN_TX_TYPE,
        timestampMs: String(now().getTime()),
        organizationId: wallet.subOrganizationId,
        parameters: {
          signWith: wallet.address,
          unsignedTransaction: prepared.unsignedTransaction,
          type: "TRANSACTION_TYPE_SOLANA",
        },
      });
      const { send, credentials } = await unit(async (tx) => ({
        send: await tx.solanaSend.create({
          data: {
            id: newId("sos"),
            userId,
            kind: direction === "in" ? "earn_in" : "earn_out",
            toAddress: venue.id,
            units: moved,
            activityBody: body,
            lastValidBlockHeight: prepared.lastValidBlockHeight,
          },
        }),
        credentials: await tx.passkeyCredential.findMany({ where: { userId }, select: { credentialId: true } }),
      }));
      return {
        send_id: send.id,
        to_name: venue.name,
        usd: dollars(moved),
        fee_usd: "0.00",
        receive: { amount: dollars(moved), currency: "USD" },
        cash_out_id: null,
        crossing_id: null,
        approval: {
          body,
          rp_id: config.rpId,
          credential_ids: credentials.map((credential) => credential.credentialId),
        },
      };
    },
  };
}
