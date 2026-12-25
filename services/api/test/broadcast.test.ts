import { describe, expect, it } from "vitest";
import { broadcastFrom, broadcastPayload, runBroadcast, type Broadcast } from "../apps/api/src/broadcast.js";
import type { Unit } from "../apps/api/src/db.js";
import type { PushTarget, SendResult } from "../apps/api/src/push.js";

const ENV = {
  FLIQ_BROADCAST: "christmas-2026",
  FLIQ_BROADCAST_TITLE: "Merry Christmas from fliq",
  FLIQ_BROADCAST_BODY: "Thank you for being here this year.",
  FLIQ_BROADCAST_UNTIL: "2026-12-26T00:00:00+01:00",
};

describe("broadcast settings", () => {
  it("reads a complete broadcast", () => {
    expect(broadcastFrom(ENV)).toEqual({
      id: "christmas-2026",
      title: "Merry Christmas from fliq",
      body: "Thank you for being here this year.",
      from: null,
      until: new Date("2026-12-25T23:00:00Z"),
      only: null,
    });
    expect(
      broadcastFrom({
        ...ENV,
        FLIQ_BROADCAST_FROM: "2026-12-25T09:00:00+01:00",
        FLIQ_BROADCAST_ONLY: "Olien, frank",
      }),
    ).toMatchObject({ from: new Date("2026-12-25T08:00:00Z"), only: ["olien", "frank"] });
  });

  it("is off when nothing is set, and says why when something is wrong", () => {
    expect(broadcastFrom({})).toBeNull();
    const cases: [NodeJS.ProcessEnv, string][] = [
      [{ ...ENV, FLIQ_BROADCAST: "merry christmas!" }, "id"],
      [{ ...ENV, FLIQ_BROADCAST_TITLE: "" }, "title"],
      [{ ...ENV, FLIQ_BROADCAST_BODY: "x".repeat(181) }, "body"],
      [{ ...ENV, FLIQ_BROADCAST_UNTIL: undefined }, "FLIQ_BROADCAST_UNTIL"],
      // Date() would read this as the year 2001.
      [{ ...ENV, FLIQ_BROADCAST_UNTIL: "26 Dec" }, "FLIQ_BROADCAST_UNTIL"],
      [{ ...ENV, FLIQ_BROADCAST_FROM: "tomorrow" }, "FLIQ_BROADCAST_FROM"],
      [{ ...ENV, FLIQ_BROADCAST_ONLY: "olien; frank" }, "FLIQ_BROADCAST_ONLY"],
    ];
    for (const [env, word] of cases) {
      const said: string[] = [];
      expect(broadcastFrom(env, (message) => said.push(message))).toBeNull();
      expect(said.join(" ")).toContain(word);
    }
  });

  it("builds an alert the phone can show", () => {
    expect(broadcastPayload({ id: "christmas-2026", title: "Hi", body: "There" })).toEqual({
      aps: { alert: { title: "Hi", body: "There" }, sound: "default" },
      kind: "announcement",
      ref_id: "christmas-2026",
    });
  });
});

// The four tables a broadcast touches, held in memory and answering only the queries it makes.
function memory(seed: {
  users: { id: string; nearAccount: string }[];
  tokens: { token: string; userId: string; platform: string }[];
}) {
  type Row = { messageId: string; token: string; leaseUntil: Date | null; deliveredAt: Date | null };
  const tokens = seed.tokens.map((row, index) => ({
    ...row,
    environment: "production",
    bundleId: "cash.fliq.app",
    createdAt: new Date(index),
  }));
  const deliveries: Row[] = [];
  const lease = (row: Row, where: { leaseUntil?: Date; OR?: unknown }) =>
    where.leaseUntil ? row.leaseUntil?.getTime() === where.leaseUntil.getTime() : true;
  const tx = {
    user: {
      findMany: async ({ where }: { where: { nearAccount: { in: string[] } } }) =>
        seed.users.filter((user) => where.nearAccount.in.includes(user.nearAccount)),
    },
    pushToken: {
      findMany: async ({ where }: { where: { platform: string; userId?: { in: string[] } } }) =>
        tokens.filter(
          (row) => row.platform === where.platform && (!where.userId || where.userId.in.includes(row.userId)),
        ),
      deleteMany: async ({ where }: { where: { token: string } }) => {
        const at = tokens.findIndex((row) => row.token === where.token);
        if (at >= 0) tokens.splice(at, 1);
      },
    },
    notificationDelivery: {
      findMany: async ({
        where,
      }: {
        where: { messageId: string; OR: [unknown, { leaseUntil: { gt: Date } }] };
      }) =>
        deliveries.filter(
          (row) =>
            row.messageId === where.messageId &&
            (row.deliveredAt !== null ||
              (row.leaseUntil !== null && row.leaseUntil > where.OR[1].leaseUntil.gt)),
        ),
      createMany: async ({ data }: { data: { messageId: string; token: string }[] }) => {
        for (const item of data)
          if (!deliveries.some((row) => row.messageId === item.messageId && row.token === item.token))
            deliveries.push({ ...item, leaseUntil: null, deliveredAt: null });
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: {
          messageId: string;
          token: string;
          leaseUntil?: Date;
          OR?: [unknown, { leaseUntil: { lt: Date } }];
        };
        data: Partial<Row>;
      }) => {
        const hit = deliveries.filter(
          (row) =>
            row.messageId === where.messageId &&
            row.token === where.token &&
            row.deliveredAt === null &&
            lease(row, where) &&
            (!where.OR || row.leaseUntil === null || row.leaseUntil < where.OR[1].leaseUntil.lt),
        );
        for (const row of hit) Object.assign(row, data);
        return { count: hit.length };
      },
    },
  };
  const unit = (async (work: (db: typeof tx) => Promise<unknown>) => work(tx)) as unknown as Unit;
  return { unit, tokens, deliveries };
}

describe("broadcast sending", () => {
  const broadcast: Broadcast = {
    id: "christmas-2026",
    title: "Merry Christmas from fliq",
    body: "Thank you for being here this year.",
    from: new Date("2026-12-25T08:00:00Z"),
    until: new Date("2026-12-25T23:00:00Z"),
    only: null,
  };
  const seed = () =>
    memory({
      users: [
        { id: "u1", nearAccount: "olien.fliq.near" },
        { id: "u2", nearAccount: "ada.fliq.near" },
      ],
      tokens: [
        { token: "a", userId: "u1", platform: "ios" },
        { token: "b", userId: "u2", platform: "ios" },
        { token: "c", userId: "u2", platform: "ios" },
        { token: "android", userId: "u2", platform: "android" },
      ],
    });
  const setup = (over: Partial<Broadcast> = {}) => {
    const store = seed();
    const sent: string[] = [];
    const state = {
      at: new Date("2026-12-25T09:00:00Z"),
      answer: (_token: string): SendResult => ({ status: 200 }),
    };
    const deps = {
      unit: store.unit,
      send: async (target: PushTarget) => {
        const result = state.answer(target.token);
        if (result.status === 200) sent.push(target.token);
        return result;
      },
      broadcast: { ...broadcast, ...over },
      account: (name: string) => `${name}.fliq.near`,
      now: () => state.at,
      log: () => {},
    };
    return { ...store, sent, state, deps };
  };

  it("reaches every iPhone once, however often it runs", async () => {
    const { deps, sent } = setup();
    expect(await runBroadcast(deps)).toBe(3);
    expect(await runBroadcast(deps)).toBe(0);
    const twice = await Promise.all([runBroadcast(deps), runBroadcast(deps)]);
    expect(twice).toEqual([0, 0]);
    expect(sent.sort()).toEqual(["a", "b", "c"]);
  });

  it("waits for its start and stops at its end", async () => {
    const { deps, state, sent } = setup();
    state.at = new Date("2026-12-25T07:59:00Z");
    expect(await runBroadcast(deps)).toBe(0);
    state.at = new Date("2026-12-25T23:00:00Z");
    expect(await runBroadcast(deps)).toBe(0);
    expect(sent).toEqual([]);
  });

  it("sends a test to named people only, then the rest without repeating them", async () => {
    const { deps, sent } = setup({ only: ["olien"] });
    expect(await runBroadcast(deps)).toBe(1);
    expect(sent).toEqual(["a"]);
    deps.broadcast = { ...deps.broadcast, only: null };
    expect(await runBroadcast(deps)).toBe(2);
    expect(sent.sort()).toEqual(["a", "b", "c"]);
  });

  it("sends nothing to anyone when the named person is not found", async () => {
    const { deps, sent } = setup({ only: ["nobody"] });
    expect(await runBroadcast(deps)).toBe(0);
    expect(sent).toEqual([]);
  });

  it("retries a phone it could not reach later, and forgets a phone whose app is gone", async () => {
    const { deps, state, sent, tokens } = setup();
    state.answer = (token) =>
      token === "b"
        ? { status: 503 }
        : token === "c"
          ? { status: 410, reason: "Unregistered" }
          : { status: 200 };
    expect(await runBroadcast(deps)).toBe(1);
    expect(tokens.map((row) => row.token)).not.toContain("c");
    state.answer = () => ({ status: 200 });
    // Too soon: the phone that failed is left alone for ten minutes.
    state.at = new Date("2026-12-25T09:05:00Z");
    expect(await runBroadcast(deps)).toBe(0);
    state.at = new Date("2026-12-25T09:11:00Z");
    expect(await runBroadcast(deps)).toBe(1);
    expect(sent.sort()).toEqual(["a", "b"]);
  });

  it("does nothing without a broadcast or without push set up", async () => {
    const { deps, sent } = setup();
    expect(await runBroadcast({ ...deps, broadcast: null })).toBe(0);
    expect(await runBroadcast({ ...deps, send: null })).toBe(0);
    expect(sent).toEqual([]);
  });
});
