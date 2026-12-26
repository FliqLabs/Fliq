import { describe, expect, it } from "vitest";
import { OLD_ACCOUNT, REFUND_BACK, type ActivityItem } from "../apps/api/src/activity.js";
import { buildApp } from "../apps/api/src/app.js";
import { signAccessToken } from "../apps/api/src/auth/tokens.js";
import { loadConfig } from "../apps/api/src/config.js";
import type { Db, Unit } from "../apps/api/src/db.js";
import { createHandlers } from "../apps/api/src/handlers.js";
import { REWARD_PARTY } from "../apps/api/src/referrals.js";
import { sandboxAdapters } from "../apps/api/src/sandbox.js";
import { DEFAULT_ROUTING_CONFIG, NO_SIGNALS } from "../packages/domain/routing.js";
import {
  createWrappedRank,
  rankPercentOf,
  wrappedBounds,
  wrappedFrom,
  wrappedKind,
  wrappedYear,
} from "../apps/api/src/wrapped.js";
import { specProblems } from "./spec-shape.js";

const CHRISTMAS = new Date("2026-12-25T10:00:00Z");
const JOINED = new Date("2026-02-01T08:00:00Z");

let made = 0;
function move(
  kind: ActivityItem["kind"],
  status: ActivityItem["status"],
  at: string,
  usd: string | null,
  extra: { party?: Partial<ActivityItem["party"]>; local?: ActivityItem["local"] } = {},
): ActivityItem {
  made += 1;
  return {
    activity_id: `act_${made}`,
    kind,
    status,
    at,
    party: {
      name: "someone",
      near_account: null,
      institution: null,
      account_last4: null,
      photo_url: null,
      ...extra.party,
    },
    provider: null,
    agent: null,
    local: extra.local ?? null,
    usd,
    token: null,
    seconds: null,
    reason: null,
    ref_id: `ref_${made}`,
    tx_hash: null,
  };
}

const person = (name: string, photo: string | null = null) => ({
  name,
  near_account: `${name.toLowerCase()}.fliq.near`,
  photo_url: photo,
});
const topUp = (at: string, usd: string | null = "10.00") => move("deposit", "received", at, usd);
const cashOut = (at: string, usd: string, amount: string, currency = "NGN") =>
  move("payout", "paid", at, usd, { local: { amount, currency } });
const sentTo = (name: string, at: string, usd = "1.00") =>
  move("transfer_out", "sent", at, usd, { party: person(name) });
const gotFrom = (name: string, at: string, usd = "1.00") =>
  move("transfer_in", "received", at, usd, { party: person(name) });

const wrapped = (items: ActivityItem[], more: { friends?: number; points?: number; now?: Date } = {}) =>
  wrappedFrom({
    items,
    joinedAt: JOINED,
    friends: more.friends ?? 0,
    points: more.points ?? 0,
    rankPercent: null,
    now: more.now ?? CHRISTMAS,
  });

describe("the season", () => {
  it("is December for that year and January for the year before", () => {
    expect(wrappedYear(CHRISTMAS)).toEqual({ year: 2026, inSeason: true });
    expect(wrappedYear(new Date("2027-01-15T12:00:00Z"))).toEqual({ year: 2026, inSeason: true });
  });

  it("is closed in every other month, and the year is the current one", () => {
    expect(wrappedYear(new Date("2026-06-10T12:00:00Z"))).toEqual({ year: 2026, inSeason: false });
    expect(wrappedYear(new Date("2027-02-10T12:00:00Z"))).toEqual({ year: 2027, inSeason: false });
  });

  it("opens and closes at midnight in Lagos, an hour before midnight UTC", () => {
    expect(wrappedYear(new Date("2026-11-30T22:59:59Z"))).toEqual({ year: 2026, inSeason: false });
    expect(wrappedYear(new Date("2026-11-30T23:00:00Z"))).toEqual({ year: 2026, inSeason: true });
    // Already 1 January 2027 in Lagos: January, so still the 2026 story.
    expect(wrappedYear(new Date("2026-12-31T23:30:00Z"))).toEqual({ year: 2026, inSeason: true });
    expect(wrappedYear(new Date("2027-01-31T22:59:59Z"))).toEqual({ year: 2026, inSeason: true });
    expect(wrappedYear(new Date("2027-01-31T23:00:00Z"))).toEqual({ year: 2027, inSeason: false });
  });

  it("shows nothing out of season, even to someone with moves", () => {
    const reply = wrapped([topUp("2026-03-02T12:00:00Z")], {
      now: new Date("2026-06-10T12:00:00Z"),
      friends: 5,
      points: 400,
    });
    expect(reply).toMatchObject({ year: 2026, available: false, moves: 0, friends: 0, points: 0 });
  });
});

describe("what counts as a move", () => {
  it("takes the year's edges in Lagos time", () => {
    expect(wrappedBounds(2026)).toEqual({
      from: new Date("2025-12-31T23:00:00Z"),
      to: new Date("2026-12-31T23:00:00Z"),
    });
    const items = [
      // 00:30 on 1 January 2027 in Lagos: next year's.
      topUp("2026-12-31T23:30:00Z", "100.00"),
      topUp("2026-12-31T22:59:59Z", "2.00"),
      // 00:30 on 1 January 2026 in Lagos: this year's, and a January move.
      topUp("2025-12-31T23:30:00Z", "1.00"),
      topUp("2025-12-31T22:59:59Z", "100.00"),
    ];
    const reply = wrapped(items);
    expect(reply).toMatchObject({ year: 2026, moves: 2, usd_in: "3.00", days_active: 2 });
    expect(reply.first_move_at).toBe("2025-12-31T23:30:00.000Z");
    expect(reply.months).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
    // In January the same clock reads the year before.
    expect(wrapped(items, { now: new Date("2027-01-10T09:00:00Z") })).toMatchObject({ year: 2026, moves: 2 });
  });

  it("counts days as Lagos calendar days", () => {
    // 00:10, 01:10 and 23:59 on 11 March in Lagos, across two days in UTC.
    const oneDay = [
      topUp("2026-03-10T23:10:00Z"),
      topUp("2026-03-11T00:10:00Z"),
      topUp("2026-03-11T22:59:00Z"),
    ];
    expect(wrapped(oneDay)).toMatchObject({ moves: 3, days_active: 1 });
    // Midnight on 12 March in Lagos.
    expect(wrapped([...oneDay, topUp("2026-03-11T23:00:00Z")])).toMatchObject({ moves: 4, days_active: 2 });
  });

  it("counts only finished moves of money", () => {
    const at = "2026-05-05T12:00:00Z";
    const reply = wrapped([
      move("payout", "paid", at, "1.00", { local: { amount: "1500.00", currency: "NGN" } }),
      move("deposit", "received", at, "1.00"),
      move("transfer_in", "received", at, "1.00"),
      move("transfer_out", "sent", at, "1.00"),
      move("payout", "pending", at, "50.00"),
      move("payout", "refunded", at, "50.00"),
      move("payout", "failed", at, "50.00"),
      move("deposit", "expired", at, "50.00"),
      move("transfer_out", "pending", at, "50.00"),
      move("refused", "refused", at, null),
    ]);
    expect(reply).toMatchObject({ moves: 4, usd_in: "2.00", usd_out: "2.00", usd_moved: "4.00" });
  });

  it("leaves out money fliq itself paid the user", () => {
    const reply = wrapped([
      move("transfer_in", "received", "2026-12-12T12:00:00Z", "40.00", { party: { name: OLD_ACCOUNT } }),
      move("transfer_in", "received", "2026-12-13T12:00:00Z", "2.00", { party: { name: REWARD_PARTY } }),
      // A failed cash-out's dollars coming back are not money the user moved in.
      move("deposit", "received", "2026-12-13T18:00:00Z", "25.00", { party: { name: REFUND_BACK } }),
      gotFrom("Tobi", "2026-12-14T12:00:00Z", "7.00"),
    ]);
    expect(reply).toMatchObject({ moves: 1, usd_in: "7.00", usd_moved: "7.00", days_active: 1 });
    expect(reply.first_move_at).toBe("2026-12-14T12:00:00.000Z");
  });
});

describe("the money", () => {
  it("adds in, out and moved in whole micro-dollars and rounds down to 2 decimals", () => {
    const at = "2026-04-04T12:00:00Z";
    const reply = wrapped([
      topUp(at, "10.019999"),
      gotFrom("Tobi", at, "0.5"),
      cashOut(at, "3.333333", "5000.00"),
      // No dollar amount counts as zero, but it is still a move.
      move("transfer_out", "sent", at, null),
      topUp(at, "1200"),
    ]);
    expect(reply).toMatchObject({
      moves: 5,
      usd_in: "1210.51",
      usd_out: "3.33",
      // 1210.519999 + 3.333333 = 1213.853332
      usd_moved: "1213.85",
    });
  });

  it("names the currency most dollars were cashed out to, with what arrived in it", () => {
    const reply = wrapped([
      cashOut("2026-06-01T12:00:00Z", "10.00", "15000.00", "NGN"),
      cashOut("2026-06-02T12:00:00Z", "5.00", "7500.50", "NGN"),
      // The old rail wrote whole units with no decimals.
      cashOut("2026-06-03T12:00:00Z", "12.00", "1550", "KES"),
    ]);
    expect(reply.cash_outs).toEqual({
      count: 3,
      usd: "27.00",
      local: { amount: "22500.50", currency: "NGN" },
    });
    expect(reply).toMatchObject({ usd_out: "27.00", usd_in: "0.00" });

    const kenya = wrapped([
      cashOut("2026-06-01T12:00:00Z", "10.00", "15000.00", "NGN"),
      cashOut("2026-06-03T12:00:00Z", "12.00", "1550", "KES"),
    ]);
    expect(kenya.cash_outs?.local).toEqual({ amount: "1550.00", currency: "KES" });
    expect(wrapped([topUp("2026-06-01T12:00:00Z")]).cash_outs).toBeNull();
  });
});

describe("the person", () => {
  it("is the fliq person with the most moves, both directions", () => {
    const reply = wrapped([
      sentTo("Tobi", "2026-07-01T12:00:00Z", "5.00"),
      gotFrom("Tobi", "2026-07-02T12:00:00Z", "2.50"),
      // The same account under a newer name and photo: the newest move's are shown.
      move("transfer_in", "received", "2026-07-03T12:00:00Z", "4.00", {
        party: {
          name: "Tobi A.",
          near_account: "tobi.fliq.near",
          photo_url: "https://img.fliq.cash/tobi.jpg",
        },
      }),
      sentTo("Ada", "2026-07-04T12:00:00Z", "500.00"),
      // A wallet on another network is not a fliq person.
      move("transfer_out", "sent", "2026-07-05T12:00:00Z", "900.00", {
        party: { name: "Base wallet 0x1234...abcd" },
      }),
      topUp("2026-07-06T12:00:00Z"),
    ]);
    expect(reply.people).toBe(2);
    expect(reply.person).toEqual({
      name: "Tobi A.",
      fliq_name: "tobi",
      photo_url: "https://img.fliq.cash/tobi.jpg",
      moves: 3,
      usd: "11.50",
    });
  });

  it("breaks a tie on moves by dollars, then by name", () => {
    const byDollars = wrapped([
      sentTo("Ada", "2026-08-01T12:00:00Z", "2.00"),
      sentTo("Ada", "2026-08-02T12:00:00Z", "3.00"),
      sentTo("Bola", "2026-08-03T12:00:00Z", "4.00"),
      gotFrom("Bola", "2026-08-04T12:00:00Z", "5.00"),
    ]);
    expect(byDollars.person).toMatchObject({ name: "Bola", fliq_name: "bola", moves: 2, usd: "9.00" });

    const byName = wrapped([
      sentTo("Bola", "2026-08-01T12:00:00Z", "2.00"),
      sentTo("Chidi", "2026-08-02T12:00:00Z", "2.00"),
      sentTo("Ada", "2026-08-03T12:00:00Z", "2.00"),
    ]);
    expect(byName.person).toMatchObject({ name: "Ada", moves: 1 });
    expect(byName.people).toBe(3);
  });

  it("is null when the user moved money with nobody on fliq", () => {
    expect(wrapped([topUp("2026-08-01T12:00:00Z")])).toMatchObject({ person: null, people: 0 });
  });
});

describe("months and weekdays", () => {
  it("gives a tie to the later month and the earlier weekday", () => {
    const reply = wrapped([
      // Monday 2 and Monday 9 March, Wednesday 1 and Wednesday 8 July.
      topUp("2026-03-02T12:00:00Z"),
      topUp("2026-03-09T12:00:00Z"),
      topUp("2026-07-01T12:00:00Z"),
      topUp("2026-07-08T12:00:00Z"),
      topUp("2026-10-16T12:00:00Z"),
    ]);
    expect(reply.months).toEqual([0, 0, 2, 0, 0, 0, 2, 0, 0, 1, 0, 0]);
    expect(reply.top_month).toBe(7);
    expect(reply.busiest_weekday).toBe(1);
  });

  it("counts Monday as 1 and Sunday as 7, in Lagos time", () => {
    // Midday on Sunday 1 March.
    expect(wrapped([topUp("2026-03-01T12:00:00Z")]).busiest_weekday).toBe(7);
    // 23:30 UTC that Sunday is already Monday in Lagos.
    expect(wrapped([topUp("2026-03-01T23:30:00Z")]).busiest_weekday).toBe(1);
    // 23:30 UTC on 31 March is already April in Lagos.
    expect(wrapped([topUp("2026-03-31T23:30:00Z")]).top_month).toBe(4);
  });
});

describe("the kind", () => {
  const oneMove = [topUp("2026-09-01T12:00:00Z")];
  const cashOuts = (count: number) =>
    Array.from({ length: count }, (_, day) =>
      cashOut(`2026-09-${String(day + 1).padStart(2, "0")}T12:00:00Z`, "5.00", "7500.00"),
    );
  const sends = (count: number) =>
    Array.from({ length: count }, (_, day) =>
      sentTo("Tobi", `2026-10-${String(day + 1).padStart(2, "0")}T12:00:00Z`),
    );

  it("is plug for someone who brought in 3 friends, whatever else they did", () => {
    expect(wrapped(oneMove, { friends: 3 }).kind).toBe("plug");
    expect(wrapped([...cashOuts(5), ...sends(5)], { friends: 3 }).kind).toBe("plug");
    expect(wrapped(oneMove, { friends: 2 }).kind).toBe("early_bird");
  });

  it("is banker for 3 cash-outs that are at least as many as the sends to fliq people", () => {
    expect(wrapped(cashOuts(3)).kind).toBe("banker");
    expect(wrapped([...cashOuts(3), ...sends(3)]).kind).toBe("banker");
    expect(wrapped([...cashOuts(3), ...sends(4)]).kind).toBe("connector");
    expect(wrapped(cashOuts(2)).kind).toBe("early_bird");
  });

  it("is connector for 3 moves with fliq people, in either direction", () => {
    expect(
      wrapped([
        sentTo("Tobi", "2026-10-01T12:00:00Z"),
        gotFrom("Tobi", "2026-10-01T13:00:00Z"),
        gotFrom("Ada", "2026-10-01T14:00:00Z"),
      ]).kind,
    ).toBe("connector");
    expect(wrapped(sends(2)).kind).toBe("early_bird");
  });

  it("is regular for 8 active days, and early_bird otherwise", () => {
    const days = (count: number) =>
      Array.from({ length: count }, (_, day) =>
        topUp(`2026-11-${String(day + 1).padStart(2, "0")}T12:00:00Z`),
      );
    expect(wrapped(days(8)).kind).toBe("regular");
    expect(wrapped(days(7)).kind).toBe("early_bird");
    // Eight moves on one day are one active day.
    expect(wrapped(Array.from({ length: 8 }, () => topUp("2026-11-01T12:00:00Z"))).kind).toBe("early_bird");
  });

  it("takes the first rule that fits", () => {
    const all = { friends: 3, cashOuts: 3, sendsToPeople: 3, movesWithPeople: 3, daysActive: 8 };
    expect(wrappedKind(all)).toBe("plug");
    expect(wrappedKind({ ...all, friends: 0 })).toBe("banker");
    expect(wrappedKind({ ...all, friends: 0, cashOuts: 2 })).toBe("connector");
    expect(wrappedKind({ ...all, friends: 0, cashOuts: 0, movesWithPeople: 2 })).toBe("regular");
    expect(
      wrappedKind({ friends: 0, cashOuts: 0, sendsToPeople: 0, movesWithPeople: 0, daysActive: 7 }),
    ).toBe("early_bird");
  });
});

describe("the reply", () => {
  it("has every field, as the spec says, for a full year", () => {
    const reply = wrappedFrom({
      items: [
        topUp("2026-11-04T18:20:00Z", "1240.50"),
        cashOut("2026-11-20T09:00:00Z", "640.00", "1004800.00"),
        sentTo("Tobi", "2026-12-01T10:00:00Z", "300.00"),
        gotFrom("Tobi", "2026-12-02T10:00:00Z", "10.00"),
        sentTo("Ada", "2026-12-03T10:00:00Z", "240.25"),
      ],
      joinedAt: new Date("2026-11-02T09:14:00Z"),
      friends: 2,
      points: 350,
      rankPercent: 8,
      now: CHRISTMAS,
    });
    expect(specProblems("Wrapped", reply)).toEqual([]);
    expect(reply).toEqual({
      year: 2026,
      available: true,
      joined_at: "2026-11-02T09:14:00.000Z",
      first_move_at: "2026-11-04T18:20:00.000Z",
      moves: 5,
      days_active: 5,
      usd_in: "1250.50",
      usd_out: "1180.25",
      usd_moved: "2430.75",
      cash_outs: { count: 1, usd: "640.00", local: { amount: "1004800.00", currency: "NGN" } },
      person: { name: "Tobi", fliq_name: "tobi", photo_url: null, moves: 2, usd: "310.00" },
      people: 2,
      months: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 3],
      top_month: 12,
      // 1, 2 and 3 December 2026 are a Tuesday, a Wednesday and a Thursday; 4 and 20 November are a Wednesday
      // and a Friday.
      busiest_weekday: 3,
      friends: 2,
      points: 350,
      kind: "connector",
      rank_percent: 8,
    });
  });

  it("is not available with no moves, and still has every field", () => {
    const reply = wrappedFrom({
      items: [move("payout", "pending", "2026-12-01T10:00:00Z", "5.00")],
      joinedAt: JOINED,
      friends: 4,
      points: 350,
      rankPercent: 12,
      now: CHRISTMAS,
    });
    expect(specProblems("Wrapped", reply)).toEqual([]);
    expect(reply).toEqual({
      year: 2026,
      available: false,
      joined_at: "2026-02-01T08:00:00.000Z",
      first_move_at: null,
      moves: 0,
      days_active: 0,
      usd_in: "0.00",
      usd_out: "0.00",
      usd_moved: "0.00",
      cash_outs: null,
      person: null,
      people: 0,
      months: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      top_month: null,
      busiest_weekday: null,
      friends: 0,
      points: 0,
      kind: "early_bird",
      rank_percent: null,
    });
  });
});

describe("the rank", () => {
  // Ten people with 1 to 10 moves each, spread over the three tables the rank reads.
  function crowd(size = 10) {
    const rows = Array.from({ length: size }, (_, index) => ({
      userId: `usr_${index + 1}`,
      moves: index + 1,
    }));
    const asked: { table: string; where: Record<string, unknown> }[] = [];
    const table = (name: string, share: (moves: number) => number) => ({
      groupBy: async ({ where }: { where: Record<string, unknown> }) => {
        asked.push({ table: name, where });
        return rows
          .map((row) => ({ userId: row.userId, _count: { _all: share(row.moves) } }))
          .filter((row) => row._count._all > 0);
      },
    });
    const tx = {
      // Odd counts sit in sends, one of every even count in cash-outs and the rest in top-ups.
      solanaSend: table("sends", (moves) => (moves % 2 ? moves : 0)),
      solanaCashOut: table("cashOuts", (moves) => (moves % 2 ? 0 : 1)),
      solanaTopUp: table("topUps", (moves) => (moves % 2 ? 0 : moves - 1)),
    } as unknown as Db;
    return { tx, asked };
  }

  it("is the share of people at or above the user, rounded up, and never under 1", () => {
    const counts = new Map(Array.from({ length: 10 }, (_, index) => [`usr_${index + 1}`, index + 1]));
    expect(rankPercentOf(counts, "usr_10")).toBe(10);
    expect(rankPercentOf(counts, "usr_9")).toBe(20);
    expect(rankPercentOf(counts, "usr_1")).toBe(100);
    // Among 400 people the first four all read as top 1%.
    const many = new Map(Array.from({ length: 400 }, (_, index) => [`usr_${index + 1}`, index + 1]));
    expect(rankPercentOf(many, "usr_400")).toBe(1);
    expect(rankPercentOf(many, "usr_398")).toBe(1);
    expect(rankPercentOf(many, "usr_397")).toBe(1);
    expect(rankPercentOf(many, "usr_396")).toBe(2);
    // People level on moves share a rank.
    const level = new Map(Array.from({ length: 10 }, (_, index) => [`usr_${index + 1}`, index < 5 ? 3 : 1]));
    expect(rankPercentOf(level, "usr_1")).toBe(10);
    expect(rankPercentOf(level, "usr_5")).toBe(10);
    expect(rankPercentOf(level, "usr_6")).toBe(60);
  });

  it("is null for someone with no moves, and when fewer than 10 people have any", () => {
    const ten = new Map(Array.from({ length: 10 }, (_, index) => [`usr_${index + 1}`, index + 1]));
    expect(rankPercentOf(ten, "usr_nobody")).toBeNull();
    const nine = new Map(Array.from({ length: 9 }, (_, index) => [`usr_${index + 1}`, index + 1]));
    expect(rankPercentOf(nine, "usr_9")).toBeNull();
  });

  it("adds a person's sends, cash-outs and top-ups in the year", async () => {
    const { tx, asked } = crowd();
    const rank = createWrappedRank();
    expect(await rank(tx, "usr_10", 2026, CHRISTMAS)).toBe(10);
    const inYear = { gte: new Date("2025-12-31T23:00:00Z"), lt: new Date("2026-12-31T23:00:00Z") };
    expect(asked).toEqual([
      { table: "sends", where: { kind: "send", state: "confirmed", createdAt: inYear } },
      { table: "cashOuts", where: { state: "settled", createdAt: inYear } },
      { table: "topUps", where: { state: "delivered", createdAt: inYear } },
    ]);
    expect(await rank(tx, "usr_4", 2026, CHRISTMAS)).toBe(70);
    expect(await rank(tx, "usr_nobody", 2026, CHRISTMAS)).toBeNull();
  });

  it("keeps the counts for the ttl, then reads them again", async () => {
    const { tx, asked } = crowd();
    const rank = createWrappedRank({ ttlMs: 60_000 });
    await rank(tx, "usr_10", 2026, CHRISTMAS);
    expect(asked).toHaveLength(3);
    expect(await rank(tx, "usr_1", 2026, new Date(CHRISTMAS.getTime() + 59_999))).toBe(100);
    expect(asked).toHaveLength(3);
    await rank(tx, "usr_1", 2026, new Date(CHRISTMAS.getTime() + 60_000));
    expect(asked).toHaveLength(6);
    // Another year is another set of counts.
    await rank(tx, "usr_1", 2025, new Date(CHRISTMAS.getTime() + 60_001));
    expect(asked).toHaveLength(9);
  });

  it("is null when fewer than 10 people moved money", async () => {
    const { tx } = crowd(9);
    expect(await createWrappedRank()(tx, "usr_9", 2026, CHRISTMAS)).toBeNull();
  });
});

// The whole route with the tables held in memory, answering only the queries Wrapped makes: the session check, the
// user's Activity on the dollar rail, their invites and points, and the three counts behind the rank.
describe("GET /v1/wrapped", () => {
  const key = Buffer.alloc(32, 1).toString("base64");
  const config = loadConfig({ FLIQ_ACCESS_SECRET: "test", FLIQ_DATA_KEY: key, FLIQ_HASH_KEY: key });
  const ME = "usr_me";
  const USDC = 1_000_000n;
  const users = [
    { id: ME, displayName: "Frank", nearAccount: "frank.fliq.near", photoUrl: null, createdAt: JOINED },
    { id: "usr_tobi", displayName: "Tobi", nearAccount: "tobi.fliq.near", photoUrl: null, createdAt: JOINED },
  ];
  const wallets = [
    { userId: ME, address: "wallet-of-frank" },
    { userId: "usr_tobi", address: "wallet-of-tobi" },
  ];
  const sends = [
    { id: "sos_1", userId: ME, toAddress: "wallet-of-tobi", units: 25n * USDC, state: "confirmed", day: 10 },
    { id: "sos_2", userId: ME, toAddress: "wallet-of-tobi", units: 70n * USDC, state: "failed", day: 10 },
    {
      id: "sos_3",
      userId: "usr_tobi",
      toAddress: "wallet-of-frank",
      units: 5_500_000n,
      state: "confirmed",
      day: 11,
    },
  ].map((row) => ({ ...row, kind: "send", createdAt: new Date(`2026-12-${row.day}T12:00:00Z`) }));
  const paid = {
    status: "paid",
    signature: "sig",
    createdAt: new Date("2026-12-05T12:00:00Z"),
    paidAt: null,
  };
  const none = { findMany: async () => [] };
  // Six people behind this user, five ahead: 12 in all.
  const others = Array.from({ length: 11 }, (_, index) => ({
    userId: `usr_other_${index}`,
    _count: { _all: index < 5 ? 5 : 1 },
  }));
  const mine = { userId: ME, _count: { _all: 1 } };
  const tx = {
    session: { findMany: async () => [{ revokedAt: null }] },
    user: {
      findUniqueOrThrow: async ({ where }: any) => users.find((user) => user.id === where.id),
      findMany: async ({ where }: any) => users.filter((user) => where.id.in.includes(user.id)),
    },
    workspace: { findFirst: async () => null },
    payout: none,
    agent: none,
    vaultDeposit: none,
    transfer: none,
    walletSend: none,
    recipient: none,
    solanaWallet: {
      findUnique: async ({ where }: any) => wallets.find((wallet) => wallet.userId === where.userId) ?? null,
      findMany: async ({ where }: any) =>
        wallets.filter((wallet) => where.address.in.includes(wallet.address)),
    },
    solanaSend: {
      findMany: async ({ where }: any) =>
        sends.filter(
          (row) =>
            where.state.in.includes(row.state) &&
            (where.userId ? row.userId === where.userId : row.toAddress === where.toAddress),
        ),
      groupBy: async () => [mine, ...others],
    },
    solanaCashOut: {
      findMany: async () => [
        {
          id: "sco_1",
          recipientId: "rcp_1",
          provider: "paycrest",
          amountUnits: 10n * USDC,
          amountOutMinor: 1_500_000n,
          currency: "NGN",
          state: "settled",
          createdAt: new Date("2026-12-12T12:00:00Z"),
        },
      ],
      groupBy: async () => [mine],
    },
    solanaTopUp: {
      findMany: async () => [
        {
          id: "stu_1",
          provider: "paycrest",
          usdUnits: 20n * USDC,
          nairaMinor: 3_000_000n,
          state: "delivered",
          // 00:30 on 1 December in Lagos.
          createdAt: new Date("2026-11-30T23:30:00Z"),
        },
      ],
      groupBy: async () => [mine],
    },
    // The old balance fliq moved over and an invite reward: on Activity, not in Wrapped.
    vaultMigrationPayment: { findFirst: async () => ({ ...paid, userId: ME, units: 99n * USDC }) },
    referralReward: { findMany: async () => [{ ...paid, id: "rrw_1", units: USDC }] },
    referral: { count: async () => 1 },
    pointsEntry: { aggregate: async () => ({ _sum: { points: 150 } }) },
  };
  const unit = (async (work: (db: Db) => Promise<unknown>) => work(tx as unknown as Db)) as Unit;
  const app = (now: Date) =>
    buildApp({
      config,
      unit,
      handlers: createHandlers({
        config,
        unit,
        email: { sendSignInLink: async () => undefined },
        provisioner: undefined as never,
        vault: undefined as never,
        quotes: {
          adapters: sandboxAdapters(),
          routing: DEFAULT_ROUTING_CONFIG,
          signals: NO_SIGNALS,
          now: () => now,
        },
        payouts: undefined as never,
        now: () => now,
      }),
    });
  const signedIn = () => ({
    authorization: `Bearer ${signAccessToken(ME, "fam_1", config.accessSecret, Math.floor(Date.now() / 1000))}`,
  });

  it("needs a signed-in user", async () => {
    const res = await app(CHRISTMAS).inject({ method: "GET", url: "/v1/wrapped" });
    expect(res.statusCode).toBe(401);
  });

  it("answers with the user's year, read from their Activity", async () => {
    const res = await app(CHRISTMAS).inject({ method: "GET", url: "/v1/wrapped", headers: signedIn() });
    expect(res.statusCode).toBe(200);
    expect(specProblems("Wrapped", res.json())).toEqual([]);
    expect(res.json()).toEqual({
      year: 2026,
      available: true,
      joined_at: "2026-02-01T08:00:00.000Z",
      first_move_at: "2026-11-30T23:30:00.000Z",
      moves: 4,
      days_active: 4,
      usd_in: "25.50",
      usd_out: "35.00",
      usd_moved: "60.50",
      cash_outs: { count: 1, usd: "10.00", local: { amount: "15000.00", currency: "NGN" } },
      person: { name: "Tobi", fliq_name: "tobi", photo_url: null, moves: 2, usd: "30.50" },
      people: 1,
      months: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4],
      top_month: 12,
      // Tuesday 1, Thursday 10, Friday 11 and Saturday 12 December: the earliest wins the tie.
      busiest_weekday: 2,
      friends: 1,
      points: 150,
      kind: "early_bird",
      rank_percent: 50,
    });
  });

  it("answers out of season with nothing to show", async () => {
    const res = await app(new Date("2026-06-10T12:00:00Z")).inject({
      method: "GET",
      url: "/v1/wrapped",
      headers: signedIn(),
    });
    expect(res.statusCode).toBe(200);
    expect(specProblems("Wrapped", res.json())).toEqual([]);
    expect(res.json()).toMatchObject({
      year: 2026,
      available: false,
      moves: 0,
      friends: 0,
      rank_percent: null,
    });
  });
});
