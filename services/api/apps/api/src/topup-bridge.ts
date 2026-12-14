import type { SolanaTopUp } from "@prisma/client";
import type { Hex } from "viem";
import { maxBridgeFee, type BaseHop, type Iris } from "../../../packages/chains/base/index.js";
import { usdcAccountOf } from "../../../packages/wallet/index.js";
import type { Db, Unit } from "./db.js";

const DOLLAR = 1_000_000n;
// Enough for many top-ups at the largest size, so the hop approves rarely.
const APPROVAL_UNITS = 100_000n * DOLLAR;
// Paycrest can call before its USDC is visible to our RPC; a hop still short after this needs a person.
const SHORT_WINDOW_MS = 15 * 60_000;
// Base confirms in seconds; a signed burn still unmined after this was dropped or replaced.
const UNMINED_WINDOW_MS = 30 * 60_000;
// Circle documents only PENDING and COMPLETE for a forward. One still not complete after this needs a person to look,
// but it keeps being followed, because the mint can still land.
const FORWARD_WINDOW_MS = 30 * 60_000;

export type TopUpBridge = {
  readonly hopAddress: string;
  // The most Circle can take to bring units to Solana, at today's Fast Transfer fees.
  feeFor(units: bigint): Promise<bigint>;
  // Burns what Paycrest delivered and follows each burn until Circle has minted on Solana.
  advance(unit: Unit): Promise<void>;
};

export function createTopUpBridge(deps: {
  hop: BaseHop;
  iris: Iris;
  now?: () => Date;
  log?: (message: string) => void;
}): TopUpBridge {
  const { hop, iris } = deps;
  const now = deps.now ?? (() => new Date());
  const log = deps.log ?? ((message: string) => console.warn(message));
  let running: Promise<void> | null = null;

  const since = (at: Date | null) => (at ? now().getTime() - at.getTime() : 0);

  async function fail(unit: Unit, row: SolanaTopUp, reason: string) {
    await unit((tx) =>
      tx.solanaTopUp.updateMany({
        where: { id: row.id, state: "bridging" },
        data: { state: "bridge_failed", bridgeError: reason },
      }),
    );
    log(
      `[topup] ${row.id} bridge_failed (${reason}): ${row.hopUnits} USDC units held on Base hop ${hop.address}`,
    );
  }

  // USDC on the hop already promised to burns that are signed but not yet mined.
  async function committed(tx: Db): Promise<bigint> {
    const sum = await tx.solanaTopUp.aggregate({
      where: { state: "bridging", bridgeTxHash: { not: null }, bridgeBurnedAt: null },
      _sum: { hopUnits: true },
    });
    return sum._sum.hopUnits ?? 0n;
  }

  async function nextNonce(tx: Db): Promise<number> {
    const last = await tx.solanaTopUp.aggregate({
      where: { bridgeHop: hop.address },
      _max: { bridgeNonce: true },
    });
    const pending = await hop.nonce();
    return Math.max(pending, (last._max.bridgeNonce ?? -1) + 1);
  }

  async function burn(unit: Unit, row: SolanaTopUp) {
    const amount = row.hopUnits as bigint;
    const reserved = await unit(committed);
    if ((await hop.usdcBalance()) - reserved < amount) {
      if (since(row.bridgeStartedAt) > SHORT_WINDOW_MS) return fail(unit, row, "hop_short");
      await unit((tx) =>
        tx.solanaTopUp.update({ where: { id: row.id }, data: { bridgeError: "hop_short" } }),
      );
      return;
    }

    const [fees, fastLeft] = await Promise.all([iris.fees(), iris.fastAllowance()]);
    const fee = fastLeft * DOLLAR >= amount ? fees.fast : fees.standard;
    const maxFee = maxBridgeFee(amount, fee);
    if (maxFee >= amount) return fail(unit, row, "below_bridge_fee");

    if ((await hop.allowance()) < amount)
      await hop.approve(APPROVAL_UNITS > amount ? APPROVAL_UNITS : amount);

    const wallet = await unit((tx) => tx.solanaWallet.findUniqueOrThrow({ where: { userId: row.userId } }));
    const tokenAccount = await usdcAccountOf(wallet.address);
    const nonce = await unit(nextNonce);
    const signed = await hop.signBurn({ amount, tokenAccount, maxFee, finality: fee.finality }, nonce);
    const claimed = await unit((tx) =>
      tx.solanaTopUp.updateMany({
        where: { id: row.id, state: "bridging", bridgeTxHash: null },
        data: {
          bridgeHop: hop.address,
          bridgeNonce: nonce,
          bridgeTxHash: signed.hash,
          bridgeRawTx: signed.raw,
          bridgeMaxFee: maxFee,
          bridgeSignedAt: now(),
          bridgeError: null,
        },
      }),
    ).catch((error: { code?: string }) => {
      if (error.code === "P2002") return { count: 0 };
      throw error;
    });
    if (claimed.count === 0) return;
    await hop
      .broadcast(signed.raw)
      .catch((error: Error) => log(`[topup] ${row.id} burn not sent yet: ${error.message}`));
  }

  async function follow(unit: Unit, row: SolanaTopUp) {
    const hash = row.bridgeTxHash as Hex;
    const status = await hop.receipt(hash);
    if (status === "reverted") return fail(unit, row, "burn_reverted");
    if (status === "pending") {
      if (since(row.bridgeSignedAt) > UNMINED_WINDOW_MS) return fail(unit, row, "burn_not_mined");
      await hop.broadcast(row.bridgeRawTx as Hex);
      return;
    }
    if (!row.bridgeBurnedAt)
      await unit((tx) => tx.solanaTopUp.update({ where: { id: row.id }, data: { bridgeBurnedAt: now() } }));

    const forward = await iris.forward(hash);
    if (forward?.forwardState === "COMPLETE") {
      await unit((tx) =>
        tx.solanaTopUp.updateMany({
          where: { id: row.id, state: "bridging" },
          data: { state: "delivered", mintSignature: forward.mintTx },
        }),
      );
      return;
    }
    if (forward?.forwardState === "FAILED") return fail(unit, row, "forward_failed");
    if (since(row.bridgeBurnedAt) > FORWARD_WINDOW_MS && row.bridgeError !== "forward_slow") {
      await unit((tx) =>
        tx.solanaTopUp.update({ where: { id: row.id }, data: { bridgeError: "forward_slow" } }),
      );
      log(
        `[topup] ${row.id} forward_slow: burned on Base ${hash} but Circle has not minted on Solana after 30 minutes (${forward?.forwardState ?? "no status"})`,
      );
    }
  }

  async function run(unit: Unit) {
    const rows = await unit((tx) =>
      tx.solanaTopUp.findMany({ where: { state: "bridging" }, orderBy: { createdAt: "asc" } }),
    );
    for (const row of rows) {
      try {
        await (row.bridgeTxHash ? follow(unit, row) : burn(unit, row));
      } catch (error) {
        log(`[topup] ${row.id} bridge step failed, will retry: ${(error as Error).message}`);
      }
    }
  }

  return {
    hopAddress: hop.address,

    async feeFor(units) {
      return maxBridgeFee(units, (await iris.fees()).fast);
    },

    // One pass at a time in this process, so two passes never pick the same nonce for different burns.
    advance(unit) {
      running ??= run(unit).finally(() => {
        running = null;
      });
      return running;
    },
  };
}
