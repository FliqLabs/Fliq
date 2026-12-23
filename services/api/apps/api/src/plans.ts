import type { Plan, Prisma } from "@prisma/client";
import { newId } from "../../../packages/db/src/ids.js";
import { USDC_DECIMALS } from "../../../packages/wallet/index.js";
import { flag } from "./config.js";
import type { Db, Unit } from "./db.js";
import { formatUnits, parseUnits } from "./deposits.js";

// fliq Plus and points.
//
// Every send to a person or a wallet costs fliq a network fee, so each account gets a few covered sends a month for
// free. After those, a small fee rides along in the send itself, straight to the treasury. fliq Plus is one payment
// from the user's wallet to the treasury: 30 days of covered sends and double points. It never renews by itself.
//
// Points are what inviting friends earns now, instead of dollars. A row in core.points is one award; the balance is
// the sum. Points are not money and cannot be moved yet; a later change may let them be turned into dollars.

export type PlanConfig = {
  // FLIQ_PLUS: when off, every send is covered and Plus cannot be bought. Points are always on.
  enabled: boolean;
  priceUnits: bigint;
  plusSends: number;
  days: number;
  freeSends: number;
  feeUnits: bigint;
  pointsMultiplier: number;
};

const usd = (value: string | undefined, fallback: string) =>
  parseUnits(value ?? fallback, USDC_DECIMALS) ?? 0n;

export function planConfigFrom(env: NodeJS.ProcessEnv): PlanConfig {
  return {
    enabled: flag(env.FLIQ_PLUS),
    priceUnits: usd(env.FLIQ_PLUS_PRICE_USD, "9.99"),
    plusSends: Number(env.FLIQ_PLUS_SENDS ?? 50),
    days: Number(env.FLIQ_PLUS_DAYS ?? 30),
    freeSends: Number(env.FLIQ_FREE_SENDS ?? 5),
    feeUnits: usd(env.FLIQ_SEND_FEE_USD, "0.20"),
    pointsMultiplier: Number(env.FLIQ_PLUS_POINTS_MULTIPLIER ?? 2),
  };
}

const DAY_MS = 24 * 60 * 60_000;
// Sends that used up a covered slot: anything the user approved, whether or not it has landed yet.
const COUNTED_STATES = ["approving", "submitted", "confirmed"] as const;
// Sends the allowance covers. Cash-outs carry the provider's fee already; Earn moves and the Plus payment are not sends.
export const COVERED_KIND = "send";
export const PLAN_SEND_KIND = "plan";
export const planMemo = (planId: string) => `fliq plus ${planId}`;
const dollars = (units: bigint) => formatUnits(units, USDC_DECIMALS);

export type Standing = {
  kind: "free" | "plus";
  plan: Plan | null;
  // A Plus payment approved and not yet confirmed: the plan starts the moment it lands.
  pending: Plan | null;
  coveredSends: number;
  usedSends: number;
  left: number;
  windowStart: Date;
  endsAt: Date | null;
  multiplier: number;
};

export type PointsAward = {
  userId: string;
  points: number;
  kind: string;
  ref: string;
  note?: string;
};

export type PlanDeps = { unit: Unit; plans: PlanConfig; now?: () => Date };

export function createPlans(deps: PlanDeps) {
  const { plans: plan } = deps;
  const now = deps.now ?? (() => new Date());

  async function livePlan(tx: Db, userId: string, at: Date) {
    const rows = await tx.plan.findMany({
      where: { userId, kind: "plus", endsAt: { gt: at } },
      orderBy: { startsAt: "desc" },
      take: 5,
    });
    if (rows.length === 0) return { live: null, pending: null };
    const sends = await tx.solanaSend.findMany({
      where: { id: { in: rows.map((row) => row.sendId) } },
      select: { id: true, state: true },
    });
    const stateOf = (row: Plan) => sends.find((send) => send.id === row.sendId)?.state ?? "failed";
    const live = rows.find((row) => stateOf(row) === "confirmed" && row.startsAt <= at) ?? null;
    const pending = rows.find((row) => ["approving", "submitted"].includes(stateOf(row))) ?? null;
    return { live, pending };
  }

  async function usedSince(tx: Db, userId: string, since: Date, until?: Date) {
    return tx.solanaSend.count({
      where: {
        userId,
        kind: COVERED_KIND,
        state: { in: [...COUNTED_STATES] },
        feeUnits: 0n,
        createdAt: { gte: since, ...(until ? { lt: until } : {}) },
      },
    });
  }

  // Where this user stands right now: which plan, how many covered sends are left, what points multiply by.
  async function standing(tx: Db, userId: string, at = now()): Promise<Standing> {
    const { live, pending } = await livePlan(tx, userId, at);
    if (live) {
      const used = await usedSince(tx, userId, live.startsAt, live.endsAt);
      return {
        kind: "plus",
        plan: live,
        pending,
        coveredSends: live.coveredSends,
        usedSends: used,
        left: Math.max(0, live.coveredSends - used),
        windowStart: live.startsAt,
        endsAt: live.endsAt,
        multiplier: plan.pointsMultiplier,
      };
    }
    const windowStart = new Date(at.getTime() - plan.days * DAY_MS);
    const used = await usedSince(tx, userId, windowStart);
    return {
      kind: "free",
      plan: null,
      pending,
      coveredSends: plan.freeSends,
      usedSends: used,
      left: Math.max(0, plan.freeSends - used),
      windowStart,
      endsAt: null,
      multiplier: 1,
    };
  }

  return {
    config: plan,
    standing,

    // What the next send to a person or a wallet costs the user: nothing while covered sends are left.
    async sendFee(tx: Db, userId: string, at = now()): Promise<bigint> {
      if (!plan.enabled) return 0n;
      const where = await standing(tx, userId, at);
      return where.left > 0 ? 0n : plan.feeUnits;
    },

    // Writes the plan a Plus payment buys. The send is drafted by the wallet code; the plan starts when it lands, or
    // when the current Plus period ends, whichever is later, so buying early never wastes days.
    async record(tx: Db, userId: string, sendId: string, at = now()): Promise<Plan> {
      const { live } = await livePlan(tx, userId, at);
      const startsAt = live && live.endsAt > at ? live.endsAt : at;
      return tx.plan.create({
        data: {
          id: newId("pln"),
          userId,
          kind: "plus",
          sendId,
          priceUnits: plan.priceUnits,
          coveredSends: plan.plusSends,
          days: plan.days,
          startsAt,
          endsAt: new Date(startsAt.getTime() + plan.days * DAY_MS),
        },
      });
    },

    // Awards points, doubled on Plus. The same kind and ref never award twice. Returns the points written, 0 if the
    // award was already there.
    async award(tx: Db, input: PointsAward, at = now()): Promise<number> {
      const where = await standing(tx, input.userId, at);
      const points = input.points * where.multiplier;
      const written = await tx.pointsEntry.createMany({
        data: [
          {
            id: newId("pts"),
            userId: input.userId,
            points,
            kind: input.kind,
            ref: input.ref,
            note: input.note ?? null,
          },
        ],
        skipDuplicates: true,
      });
      return written.count === 1 ? points : 0;
    },

    async balance(tx: Db, userId: string, since?: Date): Promise<number> {
      const sum = await tx.pointsEntry.aggregate({
        where: { userId, ...(since ? { createdAt: { gte: since } } : {}) },
        _sum: { points: true },
      });
      return sum._sum.points ?? 0;
    },

    // GET /plan.
    async overview(unitOfWork: Unit, userId: string) {
      return unitOfWork(async (tx) => {
        const at = now();
        const where = await standing(tx, userId, at);
        const monthStart = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1));
        const [points, thisMonth, recent] = await Promise.all([
          this.balance(tx, userId),
          this.balance(tx, userId, monthStart),
          tx.pointsEntry.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 20 }),
        ]);
        return {
          enabled: plan.enabled,
          plan: where.kind,
          covered_sends: where.coveredSends,
          covered_sends_left: plan.enabled ? where.left : where.coveredSends,
          resets_at:
            where.kind === "free"
              ? new Date(where.windowStart.getTime() + plan.days * DAY_MS).toISOString()
              : null,
          ends_at: where.endsAt?.toISOString() ?? null,
          pending: where.pending !== null,
          fee_usd: dollars(plan.enabled ? plan.feeUnits : 0n),
          points: { balance: points, this_month: thisMonth, multiplier: where.multiplier },
          plus: {
            price_usd: dollars(plan.priceUnits),
            covered_sends: plan.plusSends,
            days: plan.days,
            points_multiplier: plan.pointsMultiplier,
          },
          free: { covered_sends: plan.freeSends, days: plan.days },
          history: recent.map((row) => ({
            points: row.points,
            kind: row.kind,
            note: row.note,
            at: row.createdAt.toISOString(),
          })),
        };
      });
    },
  };
}

export type Plans = ReturnType<typeof createPlans>;
export type PlanRow = Prisma.PlanGetPayload<Record<string, never>>;
