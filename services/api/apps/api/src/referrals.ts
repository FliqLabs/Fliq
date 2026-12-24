import { createHmac } from "node:crypto";
import { isIPv6 } from "node:net";
import { Prisma, type Referral } from "@prisma/client";
import { USDC_DECIMALS } from "../../../packages/wallet/index.js";
import type { Config } from "./config.js";
import { flag } from "./config.js";
import type { Db, Unit } from "./db.js";
import { formatUnits, parseUnits } from "./deposits.js";
import { ApiError, conflict, invalidRequest, notFound } from "./errors.js";
import { fullName } from "./people.js";
import type { Plans } from "./plans.js";

// Invite friends. A user's code is their fliq name, so the link reads fliq.cash/i/frank. A friend says who invited
// them within JOIN_WINDOW of making their account; once they move QUALIFY dollars (a send, a cash-out or money into
// Earn) within the window, both get points (plans.ts). Points replaced the dollar rewards on 23 Dec 2026; the rows
// in referral_rewards are the ones paid before that, kept so Activity and totals still show them.

export type ReferralConfig = {
  enabled: boolean;
  inviterPoints: number;
  friendPoints: number;
  qualifyUnits: bigint;
  windowDays: number;
  lifetimeCap: number;
  linkBase: string;
  // A limited offer: invites are open until it ends, and the apps dress the invite screens for it by name.
  offer: ReferralOffer | null;
};

export type ReferralOffer = { name: string; endsAt: Date };

// FLIQ_REFERRAL_OFFER names the offer (christmas) and FLIQ_REFERRAL_OFFER_ENDS_AT is when it stops, an ISO time.
// Both are needed; a date that does not parse means no offer, so a typo never closes invites by accident.
export function referralOfferFrom(env: NodeJS.ProcessEnv): ReferralOffer | null {
  const name = env.FLIQ_REFERRAL_OFFER?.trim().toLowerCase();
  const raw = env.FLIQ_REFERRAL_OFFER_ENDS_AT?.trim() ?? "";
  // A full ISO time with its zone only. Date() reads loose text such as "3 Jan" as the year 2001.
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(raw)) return null;
  const endsAt = new Date(raw);
  if (!name || !/^[a-z0-9_-]{1,24}$/.test(name) || Number.isNaN(endsAt.getTime())) return null;
  return { name, endsAt };
}

const usd = (value: string | undefined, fallback: string) =>
  parseUnits(value ?? fallback, USDC_DECIMALS) ?? 0n;

export function referralConfigFrom(env: NodeJS.ProcessEnv): ReferralConfig {
  return {
    enabled: flag(env.FLIQ_REFERRALS),
    inviterPoints: Number(env.FLIQ_REFERRAL_INVITER_POINTS ?? 100),
    friendPoints: Number(env.FLIQ_REFERRAL_FRIEND_POINTS ?? 50),
    qualifyUnits: usd(env.FLIQ_REFERRAL_QUALIFY_USD, "5.00"),
    windowDays: Number(env.FLIQ_REFERRAL_WINDOW_DAYS ?? 14),
    lifetimeCap: Number(env.FLIQ_REFERRAL_LIFETIME_CAP ?? 50),
    linkBase: env.FLIQ_REFERRAL_LINK_BASE ?? "https://fliq.cash",
    offer: referralOfferFrom(env),
  };
}

// How long after making an account a friend may still say who invited them.
export const JOIN_WINDOW_MS = 7 * 24 * 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
// Moves that count: the friend used fliq with real dollars. A send to the inviter, or to anyone else the inviter
// brought in, does not count, or one person could pass the same five dollars round their own accounts.
const QUALIFYING_KINDS = ["send", "cash_out", "earn_in"] as const;
export const REWARD_PARTY = "fliq referral reward";
export const POINTS_KIND = { inviter: "referral_inviter", friend: "referral_friend" } as const;

// Taps on an invite link, so a friend who installs fliq afterwards finds the inviter already filled in. The key is a
// keyed hash of the phone's network (the whole IPv4 address, or the IPv6 /64, which stays put while the phone
// rotates its privacy address), never the address itself, and it is gone after CLICK_TTL_SECONDS. The friend still
// sees who it is and taps Continue, so a shared network that matches the wrong tap costs nothing.
export const CLICK_TTL_SECONDS = 2 * 60 * 60;
export type InviteClicks = {
  put(key: string, code: string, ttlSeconds: number): Promise<void>;
  take(key: string): Promise<string | null>;
};

export function memoryClicks(now: () => Date = () => new Date()): InviteClicks {
  const rows = new Map<string, { code: string; until: number }>();
  return {
    async put(key, code, ttlSeconds) {
      rows.set(key, { code, until: now().getTime() + ttlSeconds * 1000 });
    },
    async take(key) {
      const row = rows.get(key);
      rows.delete(key);
      return row && row.until > now().getTime() ? row.code : null;
    },
  };
}

export function networkOf(ip: string): string {
  const bare = ip.startsWith("::ffff:") ? ip.slice(7) : ip;
  if (!isIPv6(bare)) return bare;
  const [head = "", tail = ""] = bare.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const full = [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return full.slice(0, 4).map((part) => part.toLowerCase().replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

const dollars = (units: bigint) => formatUnits(units, USDC_DECIMALS);
const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

export type ReferralDeps = {
  unit: Unit;
  config: Config;
  referrals: ReferralConfig;
  plans: Pick<Plans, "award" | "balance">;
  clicks?: InviteClicks;
  now?: () => Date;
};

export function createReferrals(deps: ReferralDeps) {
  const { unit, config, referrals: plan, plans } = deps;
  const now = deps.now ?? (() => new Date());
  const windowMs = plan.windowDays * DAY_MS;
  const clicks = deps.clicks ?? memoryClicks(now);
  const clickKey = (ip: string) =>
    "invite-click:" + createHmac("sha256", config.accessSecret).update(networkOf(ip)).digest("hex");

  // Invites take new friends while the feature is on and, when there is a limited offer, until it ends. Friends who
  // joined before the end still earn their points afterwards (qualify below only looks at plan.enabled).
  const isOpen = () => plan.enabled && (!plan.offer || now().getTime() < plan.offer.endsAt.getTime());
  const offer = () => (plan.offer ? { name: plan.offer.name, ends_at: plan.offer.endsAt.toISOString() } : null);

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

  const rewardTerms = () => ({
    friend_usd: "0.00",
    friend_points: plan.friendPoints,
    qualify_usd: dollars(plan.qualifyUnits),
  });

  return {
    // The user's own code and link, what inviting has earned, and the friends they brought in.
    async overview(unitOfWork: Unit, userId: string) {
      return unitOfWork(async (tx) => {
        const at = now();
        const me = await tx.user.findUniqueOrThrow({ where: { id: userId } });
        const invited = await tx.referral.findMany({
          where: { inviterId: userId },
          orderBy: { createdAt: "desc" },
          take: 50,
        });
        const friends = await tx.user.findMany({ where: { id: { in: invited.map((row) => row.userId) } } });
        const paidBefore = await tx.referralReward.findMany({
          where: { userId, role: "inviter", status: "paid" },
        });
        const points = await tx.pointsEntry.findMany({ where: { userId, kind: POINTS_KIND.inviter } });
        const mine = await tx.referral.findUnique({ where: { userId } });
        const inviter = mine ? await tx.user.findUnique({ where: { id: mine.inviterId } }) : null;
        const monthStart = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1));
        const code = me.nearAccount ? label(me.nearAccount) : null;
        const sum = (rows: { points: number }[]) => rows.reduce((total, row) => total + row.points, 0);
        const usdOf = (rows: { units: bigint }[]) =>
          dollars(rows.reduce((total, row) => total + row.units, 0n));
        return {
          enabled: isOpen(),
          offer: offer(),
          code,
          link: code ? linkFor(code) : null,
          inviter_usd: "0.00",
          inviter_points: plan.inviterPoints,
          ...rewardTerms(),
          window_days: plan.windowDays,
          invited: invited.length,
          qualified: invited.filter((row) => row.status === "qualified" || row.status === "paid").length,
          earned_usd: usdOf(paidBefore),
          this_month_usd: usdOf(paidBefore.filter((row) => row.paidAt && row.paidAt >= monthStart)),
          points: sum(points),
          this_month_points: sum(points.filter((row) => row.createdAt >= monthStart)),
          total_points: await plans.balance(tx, userId),
          friends: invited.map((row) => {
            const friend = friends.find((user) => user.id === row.userId);
            const before = paidBefore.find((candidate) => candidate.referralId === row.userId);
            const award = points.find((candidate) => candidate.ref === row.userId);
            return {
              ...person(friend ?? { nearAccount: null, displayName: null, photoUrl: null }),
              status: row.status,
              joined_at: row.createdAt.toISOString(),
              earned_usd: before ? dollars(before.units) : "0.00",
              points: award?.points ?? 0,
            };
          }),
          inviter: inviter ? person(inviter) : null,
          can_set_inviter: !mine && at.getTime() - me.createdAt.getTime() < JOIN_WINDOW_MS,
        };
      });
    },

    // Who a code belongs to, for the invite page and the apps' invite step. Only what the person already shows to
    // anyone who pays them. The apps read `inviter` (ReferralJoined in the spec); the invite page reads the same
    // fields at the top level, so both stay.
    async lookup(unitOfWork: Unit, code: unknown) {
      return unitOfWork(async (tx) => {
        const user = await byCode(tx, code);
        return { inviter: person(user), ...person(user), ...rewardTerms(), offer: offer(), open: isOpen() };
      });
    },

    // The invite page saw a tap on this code. Unknown codes are refused so the store only holds real ones.
    async recordClick(unitOfWork: Unit, code: unknown, ip: string) {
      if (!isOpen()) return;
      const inviter = await unitOfWork((tx) => byCode(tx, code));
      if (inviter.nearAccount) await clicks.put(clickKey(ip), label(inviter.nearAccount), CLICK_TTL_SECONDS);
    },

    // A new user on the invite step: the code from a tap on this network in the last two hours, if any. Taken once,
    // and only while this user may still say who invited them.
    async matchClick(unitOfWork: Unit, userId: string, ip: string) {
      if (!isOpen()) return { code: null };
      const allowed = await unitOfWork(async (tx) => {
        const me = await tx.user.findUniqueOrThrow({ where: { id: userId } });
        const mine = await tx.referral.findUnique({ where: { userId } });
        return { me, open: !mine && now().getTime() - me.createdAt.getTime() < JOIN_WINDOW_MS };
      });
      if (!allowed.open) return { code: null };
      const code = await clicks.take(clickKey(ip));
      const own = allowed.me.nearAccount ? label(allowed.me.nearAccount) : null;
      return { code: code && code !== own ? code : null };
    },

    // A new user says who invited them. Once, and only soon after making the account.
    async setInviter(unitOfWork: Unit, userId: string, code: unknown) {
      if (!plan.enabled) throw new ApiError(503, "route_unavailable", "Invites are not open yet.");
      if (!isOpen()) throw conflict("This invite offer has ended.");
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
        return { inviter: person(inviter), ...rewardTerms(), offer: offer(), open: true };
      });
    },

    // Marks referrals whose friend has moved enough and gives both sides their points. Expires the rest in time.
    // An inviter past the lifetime cap gets nothing more; the friend still does.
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
        await unit(async (tx) => {
          const rewarded = await tx.referral.count({
            where: { inviterId: row.inviterId, status: "paid", userId: { not: row.userId } },
          });
          const inviterGets = rewarded < plan.lifetimeCap;
          if (inviterGets)
            await plans.award(
              tx,
              {
                userId: row.inviterId,
                points: plan.inviterPoints,
                kind: POINTS_KIND.inviter,
                ref: row.userId,
                note: "A friend you invited made their first move",
              },
              at,
            );
          await plans.award(
            tx,
            {
              userId: row.userId,
              points: plan.friendPoints,
              kind: POINTS_KIND.friend,
              ref: row.userId,
              note: "Your first move on fliq",
            },
            at,
          );
          await tx.referral.updateMany({
            where: { userId: row.userId, status: "qualified" },
            data: {
              status: inviterGets ? "paid" : "refused",
              reason: inviterGets ? null : "over the lifetime cap",
              updatedAt: at,
            },
          });
        });
        counts.qualified += 1;
      }
      return counts;
    },
  };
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
