import { randomBytes } from "node:crypto";
import { Prisma, type Referral, type ReferralReward } from "@prisma/client";
import { newId } from "../../../packages/db/src/ids.js";
import { SolanaError, USDC_DECIMALS } from "../../../packages/wallet/index.js";
import type { Config } from "./config.js";
import { flag } from "./config.js";
import type { Db, Unit } from "./db.js";
import { formatUnits, parseUnits } from "./deposits.js";
import { ApiError, conflict, invalidRequest, notFound } from "./errors.js";
import { fullName } from "./people.js";
import type { AutopayWallets } from "./vault-autopay.js";

// Invite friends. A user's code is their fliq name, so the link reads fliq.cash/i/frank. A friend says who invited
// them within JOIN_WINDOW of making their account; once they move QUALIFY dollars (a send, a cash-out or money into
// Earn) within the window, both get a dollar reward from the treasury. Rewards are paid the way old vault balances
// are (vault-autopay.ts): the signed transfer is stored before it is sent, and settled by its signature and memo, so
// nothing is ever paid twice. Caps bound what one inviter, and the whole programme, can take out in a day.
//
// A reward row's status: due (nothing sent), claiming (one worker holds it), sending (a signed transfer is stored),
// paid, waiting (tried, nothing sent, tried again later) or refused (a cap or check failed; nothing will be sent).

export type ReferralConfig = {
  enabled: boolean;
  inviterUnits: bigint;
  friendUnits: bigint;
  qualifyUnits: bigint;
  windowDays: number;
  dailyCap: number;
  lifetimeCap: number;
  dailyBudgetUnits: bigint;
  linkBase: string;
};

const usd = (value: string | undefined, fallback: string) =>
  parseUnits(value ?? fallback, USDC_DECIMALS) ?? 0n;

export function referralConfigFrom(env: NodeJS.ProcessEnv): ReferralConfig {
  return {
    enabled: flag(env.FLIQ_REFERRALS),
    inviterUnits: usd(env.FLIQ_REFERRAL_INVITER_USD, "1.00"),
    friendUnits: usd(env.FLIQ_REFERRAL_FRIEND_USD, "1.00"),
    qualifyUnits: usd(env.FLIQ_REFERRAL_QUALIFY_USD, "5.00"),
    windowDays: Number(env.FLIQ_REFERRAL_WINDOW_DAYS ?? 14),
    dailyCap: Number(env.FLIQ_REFERRAL_DAILY_CAP ?? 5),
    lifetimeCap: Number(env.FLIQ_REFERRAL_LIFETIME_CAP ?? 50),
    dailyBudgetUnits: usd(env.FLIQ_REFERRAL_DAILY_BUDGET_USD, "100.00"),
    linkBase: env.FLIQ_REFERRAL_LINK_BASE ?? "https://fliq.cash",
  };
}

// How long after making an account a friend may still say who invited them.
export const JOIN_WINDOW_MS = 7 * 24 * 60 * 60_000;
const CLAIM_STALE_MS = 5 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
// Moves that count: the friend used fliq with real dollars. A send to the inviter, or to anyone else the inviter
// brought in, does not count, or one person could pass the same five dollars round their own accounts.
const QUALIFYING_KINDS = ["send", "cash_out", "earn_in"] as const;
export const REWARD_PARTY = "fliq referral reward";
export const ROLES = ["inviter", "friend"] as const;
export type Role = (typeof ROLES)[number];

export const memoFor = (referralId: string, role: Role) => `fliq referral ${referralId} ${role}`;
const dollars = (units: bigint) => formatUnits(units, USDC_DECIMALS);
const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
const startOfDay = (at: Date) => new Date(Math.floor(at.getTime() / DAY_MS) * DAY_MS);

export type ReferralDeps = {
  unit: Unit;
  config: Config;
  referrals: ReferralConfig;
  wallets: AutopayWallets | null;
  alert: (message: string) => void;
  now?: () => Date;
  settleChecks?: number;
  settleCheckMs?: number;
};

export type PayOutcome = "off" | "busy" | "paid" | "sending" | "waiting" | "refused" | "capped";

export function createReferrals(deps: ReferralDeps) {
  const { unit, config, referrals: plan, wallets } = deps;
  const now = deps.now ?? (() => new Date());
  const settleChecks = deps.settleChecks ?? 10;
  const settleCheckMs = deps.settleCheckMs ?? 1_500;
  const windowMs = plan.windowDays * DAY_MS;

  const label = (nearAccount: string) => nearAccount.split(".")[0] ?? nearAccount;
  const linkFor = (code: string) => `${plan.linkBase}/i/${code}`;

  const person = (user: {
    nearAccount: string | null;
    displayName: string | null;
    photoUrl: string | null;
  }) => ({
    name: user.nearAccount ? label(user.nearAccount) : null,
    display_name: user.displayName,
    photo_url: user.photoUrl,
  });

  async function byCode(tx: Db, code: unknown) {
    if (typeof code !== "string" || !/^[a-z0-9_-]{1,40}$/i.test(code.trim()))
      throw invalidRequest("code must be a fliq name, such as frank.");
    const user = await tx.user.findUnique({ where: { nearAccount: fullName(code, config) } });
    if (!user) throw notFound("No one on fliq has that invite code.");
    return user;
  }

  let shortAlerted = 0;
  function release(id: string, token: string, data: Prisma.ReferralRewardUpdateManyMutationInput) {
    return unit((tx) =>
      tx.referralReward.updateMany({
        where: { id, status: "claiming", claim: token },
        data: { ...data, updatedAt: now() },
      }),
    );
  }

  const paidUnits = (rows: Pick<ReferralReward, "status" | "units">[]) =>
    rows.filter((row) => row.status === "paid").reduce((sum, row) => sum + row.units, 0n);

  return {
    // The user's own code and link, what inviting has earned, and the friends they brought in.
    async overview(unitOfWork: Unit, userId: string) {
      return unitOfWork(async (tx) => {
        const me = await tx.user.findUniqueOrThrow({ where: { id: userId } });
        const invited = await tx.referral.findMany({
          where: { inviterId: userId },
          orderBy: { createdAt: "desc" },
          take: 50,
        });
        const friends = await tx.user.findMany({ where: { id: { in: invited.map((row) => row.userId) } } });
        const rewards = await tx.referralReward.findMany({ where: { userId, role: "inviter" } });
        const mine = await tx.referral.findUnique({ where: { userId } });
        const inviter = mine ? await tx.user.findUnique({ where: { id: mine.inviterId } }) : null;
        const monthStart = new Date(Date.UTC(now().getUTCFullYear(), now().getUTCMonth(), 1));
        const code = me.nearAccount ? label(me.nearAccount) : null;
        return {
          enabled: plan.enabled,
          code,
          link: code ? linkFor(code) : null,
          inviter_usd: dollars(plan.inviterUnits),
          friend_usd: dollars(plan.friendUnits),
          qualify_usd: dollars(plan.qualifyUnits),
          window_days: plan.windowDays,
          invited: invited.length,
          qualified: invited.filter((row) => row.status === "qualified" || row.status === "paid").length,
          earned_usd: dollars(paidUnits(rewards)),
          this_month_usd: dollars(paidUnits(rewards.filter((row) => row.paidAt && row.paidAt >= monthStart))),
          friends: invited.map((row) => {
            const friend = friends.find((user) => user.id === row.userId);
            const reward = rewards.find((candidate) => candidate.referralId === row.userId);
            return {
              ...person(friend ?? { nearAccount: null, displayName: null, photoUrl: null }),
              status: row.status,
              joined_at: row.createdAt.toISOString(),
              earned_usd: reward?.status === "paid" ? dollars(reward.units) : "0.00",
            };
          }),
          inviter: inviter ? person(inviter) : null,
          can_set_inviter: !mine && now().getTime() - me.createdAt.getTime() < JOIN_WINDOW_MS,
        };
      });
    },

    // Who a code belongs to, for the invite page. Only what the person already shows to anyone who pays them.
    async lookup(unitOfWork: Unit, code: unknown) {
      return unitOfWork(async (tx) => {
        const user = await byCode(tx, code);
        return {
          ...person(user),
          friend_usd: dollars(plan.friendUnits),
          qualify_usd: dollars(plan.qualifyUnits),
        };
      });
    },

    // A new user says who invited them. Once, and only soon after making the account.
    async setInviter(unitOfWork: Unit, userId: string, code: unknown) {
      if (!plan.enabled) throw new ApiError(503, "route_unavailable", "Invites are not open yet.");
      return unitOfWork(async (tx) => {
        const inviter = await byCode(tx, code);
        if (inviter.id === userId) throw invalidRequest("That is your own code.");
        const me = await tx.user.findUniqueOrThrow({ where: { id: userId } });
        if (now().getTime() - me.createdAt.getTime() >= JOIN_WINDOW_MS)
          throw conflict("Invite codes can only be added in the first week.");
        try {
          await tx.referral.create({
            data: { userId, inviterId: inviter.id, code: label(inviter.nearAccount ?? ""), updatedAt: now() },
          });
        } catch (error) {
          if (isUniqueViolation(error)) throw conflict("An invite code is already on this account.");
          throw error;
        }
        return {
          inviter: person(inviter),
          friend_usd: dollars(plan.friendUnits),
          qualify_usd: dollars(plan.qualifyUnits),
        };
      });
    },

    // Marks referrals whose friend has moved enough, and writes their two rewards. Expires the rest in time.
    async qualify(limit = 100): Promise<{ qualified: number; expired: number }> {
      const counts = { qualified: 0, expired: 0 };
      if (!plan.enabled) return counts;
      const at = now();
      const open = await unit((tx) =>
        tx.referral.findMany({ where: { status: "joined" }, orderBy: { createdAt: "asc" }, take: limit }),
      );
      for (const row of open) {
        if (at.getTime() - row.createdAt.getTime() > windowMs) {
          const done = await unit((tx) =>
            tx.referral.updateMany({
              where: { userId: row.userId, status: "joined" },
              data: { status: "expired", updatedAt: at },
            }),
          );
          counts.expired += done.count;
          continue;
        }
        const move = await unit((tx) => qualifyingMove(tx, row, plan.qualifyUnits));
        if (!move) continue;
        const taken = await unit((tx) =>
          tx.referral.updateMany({
            where: { userId: row.userId, status: "joined" },
            data: { status: "qualified", qualifiedAt: at, qualifiedBy: move.id, updatedAt: at },
          }),
        );
        if (taken.count !== 1) continue;
        await unit((tx) =>
          tx.referralReward.createMany({
            data: [
              {
                id: newId("rwd"),
                referralId: row.userId,
                userId: row.inviterId,
                role: "inviter",
                units: plan.inviterUnits,
                memo: memoFor(row.userId, "inviter"),
                updatedAt: at,
              },
              {
                id: newId("rwd"),
                referralId: row.userId,
                userId: row.userId,
                role: "friend",
                units: plan.friendUnits,
                memo: memoFor(row.userId, "friend"),
                updatedAt: at,
              },
            ],
            skipDuplicates: true,
          }),
        );
        counts.qualified += 1;
      }
      return counts;
    },

    // Settles every stored transfer, then pays what is due. The interval in server.ts runs this.
    async pay(limit = 50): Promise<Record<PayOutcome, number>> {
      const counts = {} as Record<PayOutcome, number>;
      const count = (outcome: PayOutcome) => (counts[outcome] = (counts[outcome] ?? 0) + 1);
      if (!plan.enabled || !wallets) return counts;
      const sending = await unit((tx) =>
        tx.referralReward.findMany({ where: { status: "sending" }, take: limit }),
      );
      for (const row of sending) count(await settle(row).catch(() => "sending" as const));
      const staleClaim = new Date(now().getTime() - CLAIM_STALE_MS);
      const due = await unit((tx) =>
        tx.referralReward.findMany({
          where: {
            OR: [
              { status: "due" },
              { status: "waiting" },
              { status: "claiming", updatedAt: { lt: staleClaim } },
            ],
          },
          orderBy: { createdAt: "asc" },
          take: limit,
        }),
      );
      for (const row of due) {
        count(
          await payReward(row).catch((error: Error) => {
            console.error(`[referrals] ${row.id}: ${error.message}`);
            return "waiting" as const;
          }),
        );
      }
      await unit((tx) => markPaidReferrals(tx, now()));
      return counts;
    },
  };

  async function claim(row: ReferralReward): Promise<string | null> {
    const token = randomBytes(12).toString("hex");
    const taken = await unit((tx) =>
      tx.referralReward.updateMany({
        where: { id: row.id, status: row.status, updatedAt: row.updatedAt },
        data: { status: "claiming", claim: token, updatedAt: now() },
      }),
    );
    return taken.count === 1 ? token : null;
  }

  async function payReward(row: ReferralReward): Promise<PayOutcome> {
    const token = await claim(row);
    if (!token) return "busy";
    try {
      const at = now();
      const check = await unit((tx) => capCheck(tx, row, plan, startOfDay(at)));
      if (check === "refused") {
        await release(row.id, token, { status: "refused", error: "over the lifetime cap" });
        return "refused";
      }
      if (check === "capped") {
        await release(row.id, token, { status: "due", error: "over today's cap" });
        return "capped";
      }
      const wallet = await unit((tx) =>
        tx.solanaWallet.findUnique({ where: { userId: row.userId }, select: { address: true } }),
      );
      if (!wallet) {
        await release(row.id, token, { status: "waiting", error: "no wallet yet" });
        return "waiting";
      }
      const treasury = await wallets!.treasuryBalance();
      if (treasury < row.units) {
        await release(row.id, token, { status: "waiting", error: "treasury short" });
        if (at.getTime() - shortAlerted > 6 * 60 * 60_000) {
          shortAlerted = at.getTime();
          deps.alert(
            `[referrals] treasury is low: ${dollars(treasury)} USDC. Rewards wait until it is topped up.`,
          );
        }
        return "waiting";
      }
      const signed = await wallets!.signTreasurySend(wallet.address, row.units, row.memo);
      const stored = await release(row.id, token, {
        status: "sending",
        address: wallet.address,
        signature: signed.signature,
        wire: signed.wire,
        lastValidBlockHeight: signed.lastValidBlockHeight,
        error: null,
      });
      if (stored.count !== 1) return "busy";
      try {
        await wallets!.broadcast(signed.wire);
      } catch (error) {
        if (error instanceof SolanaError && (error.code === "rejected" || error.code === "expired")) {
          await unit((tx) =>
            tx.referralReward.updateMany({
              where: { id: row.id, status: "sending", signature: signed.signature },
              data: { status: "waiting", error: error.message.slice(0, 200), updatedAt: now() },
            }),
          );
          return "waiting";
        }
        return "sending";
      }
      for (let attempt = 0; attempt < settleChecks; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, settleCheckMs));
        const fresh = await unit((tx) => tx.referralReward.findUnique({ where: { id: row.id } }));
        if (!fresh || fresh.status !== "sending") return (fresh?.status as PayOutcome) ?? "busy";
        const outcome = await settle(fresh);
        if (outcome !== "sending") return outcome;
      }
      return "sending";
    } catch (error) {
      await release(row.id, token, {
        status: "waiting",
        error: (error as Error).message.slice(0, 200),
      }).catch(() => undefined);
      throw error;
    }
  }

  async function settle(row: ReferralReward): Promise<PayOutcome> {
    if (row.status !== "sending" || !row.signature || row.lastValidBlockHeight === null) return "waiting";
    const state = await wallets!.signatureState(row.signature, row.lastValidBlockHeight);
    const mark = (data: Prisma.ReferralRewardUpdateManyMutationInput) =>
      unit((tx) =>
        tx.referralReward.updateMany({
          where: { id: row.id, status: "sending", signature: row.signature },
          data: { ...data, updatedAt: now() },
        }),
      );
    if (state.state === "confirmed") {
      await mark({ status: "paid", paidAt: now(), error: null });
      return "paid";
    }
    if (state.state === "pending") {
      if (row.wire) await wallets!.broadcast(row.wire).catch(() => undefined);
      return "sending";
    }
    const landed = await wallets!.findTreasuryMemo(row.memo);
    if (landed) {
      await mark({ status: "paid", signature: landed, paidAt: now(), error: null });
      return "paid";
    }
    await mark({ status: "waiting", error: state.error ?? "did not land" });
    return "waiting";
  }
}

export type Referrals = ReturnType<typeof createReferrals>;

// The friend's first confirmed move of enough dollars, made after they joined and before the window closed.
async function qualifyingMove(tx: Db, row: Referral, units: bigint) {
  const family = await tx.referral.findMany({
    where: { inviterId: row.inviterId },
    select: { userId: true },
  });
  const insiders = await tx.solanaWallet.findMany({
    where: { userId: { in: [row.inviterId, ...family.map((member) => member.userId)] } },
    select: { address: true },
  });
  return tx.solanaSend.findFirst({
    where: {
      userId: row.userId,
      kind: { in: [...QUALIFYING_KINDS] },
      state: "confirmed",
      units: { gte: units },
      createdAt: { gte: row.createdAt },
      toAddress: { notIn: insiders.map((wallet) => wallet.address) },
    },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
}

// An inviter is paid for a few friends a day and so many in all; the programme pays out so much a day. A friend's
// own reward only waits on the day's budget.
async function capCheck(
  tx: Db,
  row: ReferralReward,
  plan: ReferralConfig,
  dayStart: Date,
): Promise<"ok" | "capped" | "refused"> {
  const today = await tx.referralReward.aggregate({
    where: { status: "paid", paidAt: { gte: dayStart } },
    _sum: { units: true },
  });
  if ((today._sum.units ?? 0n) + row.units > plan.dailyBudgetUnits) return "capped";
  if (row.role !== "inviter") return "ok";
  const [everPaid, paidToday] = await Promise.all([
    tx.referralReward.count({ where: { userId: row.userId, role: "inviter", status: "paid" } }),
    tx.referralReward.count({
      where: { userId: row.userId, role: "inviter", status: "paid", paidAt: { gte: dayStart } },
    }),
  ]);
  if (everPaid >= plan.lifetimeCap) return "refused";
  return paidToday >= plan.dailyCap ? "capped" : "ok";
}

async function markPaidReferrals(tx: Db, at: Date) {
  const open = await tx.referral.findMany({
    where: { status: "qualified" },
    select: { userId: true },
    take: 200,
  });
  for (const row of open) {
    const unpaid = await tx.referralReward.count({
      where: { referralId: row.userId, status: { not: "paid" } },
    });
    if (unpaid === 0)
      await tx.referral.updateMany({
        where: { userId: row.userId, status: "qualified" },
        data: { status: "paid", updatedAt: at },
      });
  }
}
