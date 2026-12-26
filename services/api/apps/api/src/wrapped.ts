import { listActivity, OLD_ACCOUNT, REFUND_BACK, type ActivityItem } from "./activity.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { REWARD_PARTY } from "./referrals.js";

// fliq Wrapped: a user's year on fliq, for the story the apps show in December and January. Every number is worked
// out from the same list the Activity screen shows, so the two can never disagree, and old-rail history is included.

export type WrappedKind = "plug" | "banker" | "connector" | "regular" | "early_bird";

export type Wrapped = {
  year: number;
  available: boolean;
  joined_at: string;
  first_move_at: string | null;
  moves: number;
  days_active: number;
  usd_in: string;
  usd_out: string;
  usd_moved: string;
  cash_outs: { count: number; usd: string; local: { amount: string; currency: string } } | null;
  person: { name: string; fliq_name: string; photo_url: string | null; moves: number; usd: string } | null;
  people: number;
  months: number[];
  top_month: number | null;
  busiest_weekday: number | null;
  friends: number;
  points: number;
  kind: WrappedKind;
  rank_percent: number | null;
};

// Lagos is UTC+1 all year, with no daylight saving. A date moved forward by this much and read with the UTC getters
// gives Lagos time. The season, the year's edges, the days, the months and the weekday are all decided this way.
export const LAGOS_OFFSET_MS = 60 * 60_000;
const inLagos = (date: Date) => new Date(date.getTime() + LAGOS_OFFSET_MS);

// The season runs through December, for that year, and through January, for the year before. In any other month
// there is nothing to show, and year is simply the current one.
export function wrappedYear(now: Date): { year: number; inSeason: boolean } {
  const local = inLagos(now);
  const year = local.getUTCFullYear();
  if (local.getUTCMonth() === 11) return { year, inSeason: true };
  if (local.getUTCMonth() === 0) return { year: year - 1, inSeason: true };
  return { year, inSeason: false };
}

// From midnight on 1 January in Lagos up to, but not including, the next one.
export function wrappedBounds(year: number): { from: Date; to: Date } {
  return {
    from: new Date(Date.UTC(year, 0, 1) - LAGOS_OFFSET_MS),
    to: new Date(Date.UTC(year + 1, 0, 1) - LAGOS_OFFSET_MS),
  };
}

const FINISHED: ReadonlySet<ActivityItem["status"]> = new Set(["paid", "received", "sent"]);
const MONEY_IN: ReadonlySet<ActivityItem["kind"]> = new Set(["deposit", "transfer_in"]);
const MONEY_OUT: ReadonlySet<ActivityItem["kind"]> = new Set(["payout", "transfer_out"]);
// fliq moving money back or across for the user, not a move the user made: the old balance paid to the new wallet,
// a reward, and a failed cash-out's dollars coming back.
const NOT_A_MOVE: ReadonlySet<string> = new Set([OLD_ACCOUNT, REWARD_PARTY, REFUND_BACK]);

const USD_DECIMALS = 6;
const LOCAL_DECIMALS = 2;

// A decimal string as whole units of its smallest part, so money is never a float. Digits past the smallest part are
// dropped. Null, or text that is not a plain decimal, counts as zero. Paid API calls write usd with a leading $.
function unitsOf(text: string | null, decimals: number): bigint {
  const match = /^\$?(\d+)(?:\.(\d+))?$/.exec(text?.trim() ?? "");
  if (!match) return 0n;
  const fraction = (match[2] ?? "").slice(0, decimals).padEnd(decimals, "0");
  return BigInt(match[1] as string) * 10n ** BigInt(decimals) + BigInt(fraction);
}

// Two decimals, rounded down.
function twoDecimals(units: bigint, decimals: number): string {
  const cents = units / 10n ** BigInt(decimals - 2);
  return `${cents / 100n}.${(cents % 100n).toString().padStart(2, "0")}`;
}
const dollars = (micro: bigint) => twoDecimals(micro, USD_DECIMALS);

const bigger = (a: bigint, b: bigint) => (a > b ? 1 : a < b ? -1 : 0);
const sooner = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// First match wins.
export function wrappedKind(stats: {
  friends: number;
  cashOuts: number;
  sendsToPeople: number;
  movesWithPeople: number;
  daysActive: number;
}): WrappedKind {
  if (stats.friends >= 3) return "plug";
  if (stats.cashOuts >= 3 && stats.cashOuts >= stats.sendsToPeople) return "banker";
  if (stats.movesWithPeople >= 3) return "connector";
  if (stats.daysActive >= 8) return "regular";
  return "early_bird";
}

export function wrappedFrom(input: {
  items: ActivityItem[];
  joinedAt: Date;
  friends: number;
  points: number;
  rankPercent: number | null;
  now: Date;
}): Wrapped {
  const { year, inSeason } = wrappedYear(input.now);
  const { from, to } = wrappedBounds(year);
  const moves = inSeason
    ? input.items
        .map((item) => ({ item, at: new Date(item.at) }))
        .filter(
          ({ item, at }) =>
            at >= from &&
            at < to &&
            FINISHED.has(item.status) &&
            (MONEY_IN.has(item.kind) || MONEY_OUT.has(item.kind)) &&
            !NOT_A_MOVE.has(item.party.name),
        )
    : [];
  const months = Array.from({ length: 12 }, () => 0);
  if (moves.length === 0)
    return {
      year,
      available: false,
      joined_at: input.joinedAt.toISOString(),
      first_move_at: null,
      moves: 0,
      days_active: 0,
      usd_in: dollars(0n),
      usd_out: dollars(0n),
      usd_moved: dollars(0n),
      cash_outs: null,
      person: null,
      people: 0,
      months,
      top_month: null,
      busiest_weekday: null,
      friends: 0,
      points: 0,
      kind: "early_bird",
      rank_percent: null,
    };

  const days = new Set<string>();
  const weekdays = Array.from({ length: 7 }, () => 0);
  let first = moves[0]!.at;
  let usdIn = 0n;
  let usdOut = 0n;
  let cashOuts = 0;
  let cashOutUsd = 0n;
  let sendsToPeople = 0;
  let movesWithPeople = 0;
  const currencies = new Map<string, { usd: bigint; local: bigint }>();
  const people = new Map<
    string,
    { account: string; name: string; photoUrl: string | null; latest: Date; moves: number; usd: bigint }
  >();

  for (const { item, at } of moves) {
    const local = inLagos(at);
    days.add(local.toISOString().slice(0, 10));
    months[local.getUTCMonth()]! += 1;
    // getUTCDay counts from Sunday as 0; the reply counts from Monday as 1.
    weekdays[(local.getUTCDay() + 6) % 7]! += 1;
    if (at < first) first = at;

    const usd = unitsOf(item.usd, USD_DECIMALS);
    if (MONEY_IN.has(item.kind)) usdIn += usd;
    else usdOut += usd;

    if (item.kind === "payout") {
      cashOuts += 1;
      cashOutUsd += usd;
      if (item.local) {
        const code = item.local.currency.toUpperCase();
        const sum = currencies.get(code) ?? { usd: 0n, local: 0n };
        sum.usd += usd;
        sum.local += unitsOf(item.local.amount, LOCAL_DECIMALS);
        currencies.set(code, sum);
      }
    }

    const account = item.party.near_account;
    if (account && (item.kind === "transfer_in" || item.kind === "transfer_out")) {
      movesWithPeople += 1;
      if (item.kind === "transfer_out") sendsToPeople += 1;
      const known = people.get(account);
      const person = known ?? {
        account,
        name: item.party.name,
        photoUrl: null,
        latest: at,
        moves: 0,
        usd: 0n,
      };
      person.moves += 1;
      person.usd += usd;
      // The name and photo are the ones on the newest move, the way the person looks now.
      if (!known || at >= person.latest) {
        person.name = item.party.name;
        person.photoUrl = item.party.photo_url;
        person.latest = at;
      }
      people.set(account, person);
    }
  }

  // Most dollars cashed out; a tie goes to the currency that sorts first.
  const [topCurrency] = [...currencies].sort(
    ([a, sumA], [b, sumB]) => bigger(sumB.usd, sumA.usd) || sooner(a, b),
  );
  // Most moves, then most dollars, then the name.
  const [topPerson] = [...people.values()].sort(
    (a, b) =>
      b.moves - a.moves || bigger(b.usd, a.usd) || sooner(a.name, b.name) || sooner(a.account, b.account),
  );
  const mostInAMonth = Math.max(...months);
  const mostInAWeekday = Math.max(...weekdays);
  const daysActive = days.size;

  return {
    year,
    available: true,
    joined_at: input.joinedAt.toISOString(),
    first_move_at: first.toISOString(),
    moves: moves.length,
    days_active: daysActive,
    usd_in: dollars(usdIn),
    usd_out: dollars(usdOut),
    usd_moved: dollars(usdIn + usdOut),
    cash_outs:
      cashOuts > 0
        ? {
            count: cashOuts,
            usd: dollars(cashOutUsd),
            // A cash-out always names its local amount. Without one, the dollars are all there is to show.
            local: topCurrency
              ? { amount: twoDecimals(topCurrency[1].local, LOCAL_DECIMALS), currency: topCurrency[0] }
              : { amount: dollars(cashOutUsd), currency: "USD" },
          }
        : null,
    person: topPerson
      ? {
          name: topPerson.name,
          fliq_name: topPerson.account.split(".")[0] as string,
          photo_url: topPerson.photoUrl,
          moves: topPerson.moves,
          usd: dollars(topPerson.usd),
        }
      : null,
    people: people.size,
    months,
    // On a tie the later month wins, and the earlier weekday.
    top_month: months.lastIndexOf(mostInAMonth) + 1,
    busiest_weekday: weekdays.indexOf(mostInAWeekday) + 1,
    friends: input.friends,
    points: input.points,
    kind: wrappedKind({ friends: input.friends, cashOuts, sendsToPeople, movesWithPeople, daysActive }),
    rank_percent: input.rankPercent,
  };
}

export type WrappedRank = (tx: Db, userId: string, year: number, now: Date) => Promise<number | null>;

// A rank only means something in a crowd.
const RANK_MIN_USERS = 10;

// "Top N%": where this user's count sits among everyone with at least one. Null when they have none, or when too
// few people have any.
export function rankPercentOf(counts: ReadonlyMap<string, number>, userId: string): number | null {
  const mine = counts.get(userId) ?? 0;
  if (mine === 0 || counts.size < RANK_MIN_USERS) return null;
  let ahead = 0;
  for (const count of counts.values()) if (count > mine) ahead += 1;
  return Math.max(1, Math.ceil(((ahead + 1) * 100) / counts.size));
}

// Ranks a user among everyone who started a money move in the year: a confirmed send, a settled cash-out or a
// delivered top-up on the dollar rail. The old rail is left out on purpose: it is closed, so nobody can add to a
// count there. The counts for a year are kept in memory for ttlMs, so a busy Home screen does not run the three
// queries on every load.
export function createWrappedRank({ ttlMs = 10 * 60_000 }: { ttlMs?: number } = {}): WrappedRank {
  const kept = new Map<number, { until: number; counts: Map<string, number> }>();
  return async (tx, userId, year, now) => {
    const fresh = kept.get(year);
    if (fresh && now.getTime() < fresh.until) return rankPercentOf(fresh.counts, userId);
    const { from, to } = wrappedBounds(year);
    const inYear = { createdAt: { gte: from, lt: to } };
    const groups = await Promise.all([
      tx.solanaSend.groupBy({
        by: ["userId"],
        where: { kind: "send", state: "confirmed", ...inYear },
        _count: { _all: true },
      }),
      tx.solanaCashOut.groupBy({
        by: ["userId"],
        where: { state: "settled", ...inYear },
        _count: { _all: true },
      }),
      tx.solanaTopUp.groupBy({
        by: ["userId"],
        where: { state: "delivered", ...inYear },
        _count: { _all: true },
      }),
    ]);
    const counts = new Map<string, number>();
    for (const row of groups.flat()) counts.set(row.userId, (counts.get(row.userId) ?? 0) + row._count._all);
    kept.set(year, { until: now.getTime() + ttlMs, counts });
    return rankPercentOf(counts, userId);
  };
}

// The newest moves read for one user. A year with more than this many rows on Activity counts only the newest.
const MOVES_READ = 2000;

// GET /wrapped.
export async function wrappedFor(
  tx: Db,
  config: Config,
  userId: string,
  now: Date,
  rank: WrappedRank,
): Promise<Wrapped> {
  const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { createdAt: true } });
  const { year, inSeason } = wrappedYear(now);
  const nothing = { joinedAt: user.createdAt, friends: 0, points: 0, rankPercent: null, now };
  if (!inSeason) return wrappedFrom({ ...nothing, items: [] });
  const { from, to } = wrappedBounds(year);
  const inYear = { createdAt: { gte: from, lt: to } };
  const { items } = await listActivity(tx, config, userId, "mine", MOVES_READ, undefined);
  const friends = await tx.referral.count({ where: { inviterId: userId, ...inYear } });
  const points = await tx.pointsEntry.aggregate({ where: { userId, ...inYear }, _sum: { points: true } });
  return wrappedFrom({
    items,
    joinedAt: user.createdAt,
    friends,
    points: points._sum.points ?? 0,
    rankPercent: await rank(tx, userId, year, now),
    now,
  });
}
