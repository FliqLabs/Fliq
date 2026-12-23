import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { createDatabase, unitOf } from "../apps/api/src/db.js";
import { createPlans, planConfigFrom } from "../apps/api/src/plans.js";

const enabled =
  /@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? "") &&
  Boolean(process.env.FLIQ_ACCESS_SECRET);

const DAY = 24 * 60 * 60_000;

describe.skipIf(!enabled)("covered sends, fliq Plus and points", () => {
  if (!enabled) {
    it("needs DATABASE_URL pointing at a local database", () => {});
    return;
  }

  const db = createDatabase();
  const unit = unitOf(db);
  const suffix = randomBytes(4).toString("hex");
  const userIds: string[] = [];
  let clock = new Date("2026-12-23T10:00:00Z");
  const plans = createPlans({
    unit,
    plans: planConfigFrom({ FLIQ_PLUS: "on", FLIQ_FREE_SENDS: "2", FLIQ_PLUS_SENDS: "4" }),
    now: () => clock,
  });

  let count = 0;
  async function person() {
    count += 1;
    const id = `usr_plan${count}${suffix}`;
    await db.user.create({ data: { id, nearAccount: `plan${count}${suffix}.fliq.near`, createdAt: clock } });
    userIds.push(id);
    return id;
  }
  const send = (
    userId: string,
    options: { state?: string; kind?: string; feeUnits?: bigint; at?: Date } = {},
  ) =>
    db.solanaSend.create({
      data: {
        id: `sos_${randomBytes(6).toString("hex")}`,
        userId,
        kind: options.kind ?? "send",
        toAddress: "to".padEnd(32, "1"),
        units: 1_000_000n,
        feeUnits: options.feeUnits ?? 0n,
        activityBody: "",
        lastValidBlockHeight: 1n,
        state: options.state ?? "confirmed",
        createdAt: options.at ?? clock,
      },
    });
  const fee = (userId: string) => unit((tx) => plans.sendFee(tx, userId, clock));

  afterAll(async () => {
    await db.pointsEntry.deleteMany({ where: { userId: { in: userIds } } });
    await db.plan.deleteMany({ where: { userId: { in: userIds } } });
    await db.solanaSend.deleteMany({ where: { userId: { in: userIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.$disconnect();
  });

  it("covers the first sends of a month, then charges the fee; cash-outs and old sends do not count", async () => {
    const user = await person();
    expect(await plans.overview(unit, user)).toMatchObject({
      plan: "free",
      covered_sends: 2,
      covered_sends_left: 2,
      fee_usd: "0.20",
      plus: { price_usd: "9.99", covered_sends: 4, days: 30, points_multiplier: 2 },
    });
    expect(await fee(user)).toBe(0n);
    await send(user, { kind: "cash_out" });
    await send(user, { state: "failed" });
    await send(user, { state: "prepared" });
    await send(user, { at: new Date(clock.getTime() - 31 * DAY) });
    expect(await fee(user)).toBe(0n);
    await send(user);
    await send(user, { state: "submitted" });
    expect(await fee(user)).toBe(200_000n);
    expect(await plans.overview(unit, user)).toMatchObject({ covered_sends_left: 0 });
    await send(user, { feeUnits: 200_000n });
    expect(await plans.overview(unit, user)).toMatchObject({ covered_sends_left: 0 });
  });

  it("starts Plus when its payment lands, counts its sends from then, and stacks a second period after the first", async () => {
    const user = await person();
    await send(user);
    await send(user);
    expect(await fee(user)).toBe(200_000n);

    const payment = await send(user, { kind: "plan", state: "submitted" });
    const plan = await unit((tx) => plans.record(tx, user, payment.id, clock));
    expect(await plans.overview(unit, user)).toMatchObject({ plan: "free", pending: true });
    expect(await fee(user)).toBe(200_000n);

    await db.solanaSend.update({ where: { id: payment.id }, data: { state: "confirmed" } });
    expect(await plans.overview(unit, user)).toMatchObject({
      plan: "plus",
      pending: false,
      covered_sends: 4,
      covered_sends_left: 4,
      ends_at: plan.endsAt.toISOString(),
      points: { multiplier: 2 },
    });
    expect(await fee(user)).toBe(0n);
    for (let i = 0; i < 4; i++) await send(user);
    expect(await fee(user)).toBe(200_000n);

    const again = await send(user, { kind: "plan" });
    const next = await unit((tx) => plans.record(tx, user, again.id, clock));
    expect(next.startsAt.toISOString()).toBe(plan.endsAt.toISOString());
    expect(await plans.overview(unit, user)).toMatchObject({ plan: "plus", covered_sends_left: 0 });

    clock = new Date(plan.endsAt.getTime() + 1);
    expect(await plans.overview(unit, user)).toMatchObject({
      plan: "plus",
      covered_sends_left: 4,
      ends_at: next.endsAt.toISOString(),
    });
    clock = new Date(next.endsAt.getTime() + 1);
    expect(await plans.overview(unit, user)).toMatchObject({ plan: "free" });
    clock = new Date("2026-12-23T10:00:00Z");
  });

  it("awards points once per kind and ref, doubled on Plus", async () => {
    const user = await person();
    const award = () =>
      unit((tx) => plans.award(tx, { userId: user, points: 10, kind: "test", ref: `one-${suffix}` }, clock));
    expect(await award()).toBe(10);
    expect(await award()).toBe(0);
    const payment = await send(user, { kind: "plan" });
    await unit((tx) => plans.record(tx, user, payment.id, clock));
    expect(
      await unit((tx) =>
        plans.award(tx, { userId: user, points: 10, kind: "test", ref: `two-${suffix}` }, clock),
      ),
    ).toBe(20);
    expect(await plans.overview(unit, user)).toMatchObject({ points: { balance: 30, this_month: 30 } });
  });

  it("covers every send and sells nothing while Plus is off", async () => {
    const off = createPlans({ unit, plans: planConfigFrom({}), now: () => clock });
    const user = await person();
    for (let i = 0; i < 6; i++) await send(user);
    expect(await unit((tx) => off.sendFee(tx, user, clock))).toBe(0n);
    expect(await off.overview(unit, user)).toMatchObject({
      enabled: false,
      fee_usd: "0.00",
      covered_sends_left: 5,
    });
  });
});
