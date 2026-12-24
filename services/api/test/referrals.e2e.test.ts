import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { loadConfig } from "../apps/api/src/config.js";
import { createDatabase, unitOf } from "../apps/api/src/db.js";
import { createPlans, planConfigFrom } from "../apps/api/src/plans.js";
import { specProblems } from "./spec-shape.js";
import {
  JOIN_WINDOW_MS,
  POINTS_KIND,
  createReferrals,
  memoryClicks,
  referralConfigFrom,
} from "../apps/api/src/referrals.js";

// Throwaway local database only; Prisma loads .env, which may point at a shared one.
const enabled =
  /@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? "") &&
  Boolean(process.env.FLIQ_ACCESS_SECRET);

const DOLLAR = 1_000_000n;
const DAY = 24 * 60 * 60_000;

describe.skipIf(!enabled)("invite friends", () => {
  if (!enabled) {
    it("needs DATABASE_URL pointing at a local database", () => {});
    return;
  }

  const db = createDatabase();
  const unit = unitOf(db);
  const config = loadConfig({ ...process.env, NEAR_ROOT_ACCOUNT: "fliq.near" });
  const suffix = randomBytes(4).toString("hex");
  const userIds: string[] = [];
  let clock = new Date("2026-12-23T10:00:00Z");

  const plans = createPlans({ unit, plans: planConfigFrom({ FLIQ_PLUS: "on" }), now: () => clock });
  const plan = referralConfigFrom({ FLIQ_REFERRALS: "on", FLIQ_REFERRAL_LIFETIME_CAP: "2" });
  const referrals = (overrides: Partial<typeof plan> = {}) =>
    createReferrals({ unit, config, referrals: { ...plan, ...overrides }, plans, now: () => clock });

  let count = 0;
  async function person(options: { createdAt?: Date } = {}) {
    count += 1;
    const name = `ref${count}${suffix}`;
    const id = `usr_${name}`;
    await db.user.create({
      data: {
        id,
        nearAccount: `${name}.fliq.near`,
        displayName: name,
        createdAt: options.createdAt ?? clock,
      },
    });
    const address = name.padEnd(32, "1");
    await db.solanaWallet.create({
      data: { id: `sow_${name}`, userId: id, subOrganizationId: `org-${name}`, walletId: "w", address },
    });
    userIds.push(id);
    return { id, name, address };
  }
  const send = (userId: string, to: string, units: bigint, state = "confirmed", kind = "send") =>
    db.solanaSend.create({
      data: {
        id: `sos_${randomBytes(6).toString("hex")}`,
        userId,
        kind,
        toAddress: to,
        units,
        activityBody: "",
        lastValidBlockHeight: 1n,
        state,
        createdAt: clock,
      },
    });
  const referral = (userId: string) => db.referral.findUniqueOrThrow({ where: { userId } });
  const pointsOf = (userId: string) =>
    db.pointsEntry.findMany({ where: { userId }, orderBy: { createdAt: "asc" } });

  async function invited(inviter: { id: string; name: string }) {
    const friend = await person();
    await referrals().setInviter(unit, friend.id, inviter.name);
    return friend;
  }

  afterAll(async () => {
    await db.pointsEntry.deleteMany({ where: { userId: { in: userIds } } });
    await db.plan.deleteMany({ where: { userId: { in: userIds } } });
    await db.referral.deleteMany({ where: { userId: { in: userIds } } });
    await db.solanaSend.deleteMany({ where: { userId: { in: userIds } } });
    await db.solanaWallet.deleteMany({ where: { userId: { in: userIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.$disconnect();
  });

  it("gives everyone a code and a link, and lets a new user say who invited them once", async () => {
    const inviter = await person();
    const friend = await person();
    const before = await referrals().overview(unit, inviter.id);
    expect(specProblems("ReferralOverview", before)).toEqual([]);
    expect(before).toMatchObject({
      enabled: true,
      code: inviter.name,
      link: `https://fliq.cash/i/${inviter.name}`,
      inviter_points: 100,
      friend_points: 50,
      inviter_usd: "0.00",
      invited: 0,
      points: 0,
    });
    expect(specProblems("ReferralJoined", await referrals().lookup(unit, inviter.name))).toEqual([]);
    expect(await referrals().lookup(unit, inviter.name)).toMatchObject({
      inviter: { name: inviter.name },
      name: inviter.name,
      friend_points: 50,
      qualify_usd: "5.00",
    });

    await expect(referrals().setInviter(unit, friend.id, friend.name)).rejects.toMatchObject({ status: 400 });
    await expect(referrals().setInviter(unit, friend.id, "nobody" + suffix)).rejects.toMatchObject({
      status: 404,
    });
    await expect(referrals().setInviter(unit, friend.id, "not a code!")).rejects.toMatchObject({
      status: 400,
    });
    const joined = await referrals().setInviter(unit, friend.id, inviter.name.toUpperCase());
    expect(joined.inviter.name).toBe(inviter.name);
    expect(specProblems("ReferralJoined", joined)).toEqual([]);
    expect(joined.friend_points).toBe(50);
    await expect(referrals().setInviter(unit, friend.id, inviter.name)).rejects.toMatchObject({
      status: 409,
    });

    const after = await referrals().overview(unit, inviter.id);
    expect(specProblems("ReferralOverview", after)).toEqual([]);
    expect(after.invited).toBe(1);
    expect(after.friends[0]).toMatchObject({ name: friend.name, status: "joined", points: 0 });
    expect((await referrals().overview(unit, friend.id)).inviter).toMatchObject({ name: inviter.name });
  });

  it("refuses a code on an account older than a week", async () => {
    const inviter = await person();
    const old = await person({ createdAt: new Date(clock.getTime() - JOIN_WINDOW_MS - 1) });
    await expect(referrals().setInviter(unit, old.id, inviter.name)).rejects.toMatchObject({ status: 409 });
    expect((await referrals().overview(unit, old.id)).can_set_inviter).toBe(false);
  });

  it("gives both sides points on the friend's first real move of five dollars, not on one to the inviter's circle", async () => {
    const inviter = await person();
    const friend = await person();
    const sibling = await invited(inviter);
    await referrals().setInviter(unit, friend.id, inviter.name);
    const outsider = await person();

    await send(friend.id, inviter.address, 5n * DOLLAR);
    await send(friend.id, sibling.address, 5n * DOLLAR);
    await send(friend.id, outsider.address, 4_990_000n);
    await send(friend.id, outsider.address, 5n * DOLLAR, "failed");
    expect(await referrals().qualify()).toEqual({ qualified: 0, expired: 0 });
    expect((await referral(friend.id)).status).toBe("joined");

    const real = await send(friend.id, outsider.address, 5n * DOLLAR);
    expect(await referrals().qualify()).toEqual({ qualified: 1, expired: 0 });
    expect(await referral(friend.id)).toMatchObject({ status: "paid", qualifiedBy: real.id });
    expect((await pointsOf(inviter.id)).map((row) => [row.kind, row.ref, row.points])).toEqual([
      [POINTS_KIND.inviter, friend.id, 100],
    ]);
    expect((await pointsOf(friend.id)).map((row) => [row.kind, row.points])).toEqual([
      [POINTS_KIND.friend, 50],
    ]);
    expect(await referrals().qualify()).toEqual({ qualified: 0, expired: 0 });
    expect(await pointsOf(inviter.id)).toHaveLength(1);

    const overview = await referrals().overview(unit, inviter.id);
    expect(overview).toMatchObject({ qualified: 1, points: 100, this_month_points: 100, total_points: 100 });
    expect(overview.friends.find((row) => row.name === friend.name)).toMatchObject({
      status: "paid",
      points: 100,
    });
    expect((await plans.overview(unit, friend.id)).points).toMatchObject({ balance: 50, this_month: 50 });
  });

  it("expires a referral whose friend never moved money in the window", async () => {
    const inviter = await person();
    const friend = await invited(inviter);
    clock = new Date(clock.getTime() + 15 * DAY);
    await send(friend.id, inviter.address, 10n * DOLLAR);
    expect(await referrals().qualify()).toMatchObject({ qualified: 0 });
    expect((await referral(friend.id)).status).toBe("expired");
    clock = new Date(clock.getTime() - 15 * DAY);
  });

  it("doubles the inviter's points on fliq Plus", async () => {
    const inviter = await person();
    const outsider = await person();
    const payment = await send(inviter.id, outsider.address, 9_990_000n, "confirmed", "plan");
    await unit((tx) => plans.record(tx, inviter.id, payment.id, clock));
    const friend = await invited(inviter);
    await send(friend.id, outsider.address, 5n * DOLLAR);
    expect(await referrals().qualify()).toEqual({ qualified: 1, expired: 0 });
    expect((await pointsOf(inviter.id)).map((row) => row.points)).toEqual([200]);
    expect((await pointsOf(friend.id)).map((row) => row.points)).toEqual([50]);
  });

  it("stops an inviter at the lifetime cap; the friend still gets theirs", async () => {
    const inviter = await person();
    const outsider = await person();
    const friends = [];
    for (let i = 0; i < 3; i++) {
      const friend = await invited(inviter);
      await send(friend.id, outsider.address, 5n * DOLLAR);
      friends.push(friend);
    }
    expect(await referrals().qualify()).toEqual({ qualified: 3, expired: 0 });
    expect(await pointsOf(inviter.id)).toHaveLength(2);
    const statuses = await Promise.all(friends.map(async (friend) => (await referral(friend.id)).status));
    expect(statuses.sort()).toEqual(["paid", "paid", "refused"]);
    for (const friend of friends) expect(await pointsOf(friend.id)).toHaveLength(1);
  });

  it("fills the inviter in for a friend who tapped the link before installing", async () => {
    const inviter = await person();
    const friend = await person();
    const clicks = memoryClicks(() => clock);
    const withClicks = () =>
      createReferrals({ unit, config, referrals: plan, plans, clicks, now: () => clock });
    await withClicks().recordClick(unit, inviter.name, "2c0f:2a80:10:a1b2::5");
    // A different network sees nothing; the same /64 after an address change gets the code, once.
    expect(await withClicks().matchClick(unit, friend.id, "102.89.33.10")).toEqual({ code: null });
    expect(await withClicks().matchClick(unit, friend.id, "2c0f:2a80:10:a1b2::9")).toEqual({
      code: inviter.name,
    });
    expect(await withClicks().matchClick(unit, friend.id, "2c0f:2a80:10:a1b2::9")).toEqual({ code: null });
    await expect(withClicks().recordClick(unit, "nobody-has-this", "102.89.33.10")).rejects.toThrow();
    // Your own tap, or an account that already has an inviter, fills nothing in.
    await withClicks().recordClick(unit, inviter.name, "102.89.33.11");
    expect(await withClicks().matchClick(unit, inviter.id, "102.89.33.11")).toEqual({ code: null });
    await referrals().setInviter(unit, friend.id, inviter.name);
    await withClicks().recordClick(unit, inviter.name, "102.89.33.12");
    expect(await withClicks().matchClick(unit, friend.id, "102.89.33.12")).toEqual({ code: null });
  });

  it("does nothing while invites are off", async () => {
    const inviter = await person();
    const friend = await person();
    const off = referrals({ enabled: false });
    await expect(off.setInviter(unit, friend.id, inviter.name)).rejects.toMatchObject({ status: 503 });
    expect(await off.qualify()).toEqual({ qualified: 0, expired: 0 });
    expect((await off.overview(unit, inviter.id)).enabled).toBe(false);
  });

  it("runs a limited offer: open with its end date, then closed to new friends while earlier ones still earn", async () => {
    clock = new Date("2026-12-25T10:00:00Z");
    const offer = { name: "christmas", endsAt: new Date("2027-01-03T22:59:59Z") };
    const inviter = await person();
    const early = await person();
    const late = await person({ createdAt: new Date("2027-01-03T23:30:00Z") });

    const during = await referrals({ offer }).overview(unit, inviter.id);
    expect(during).toMatchObject({ enabled: true, offer: { name: "christmas", ends_at: "2027-01-03T22:59:59.000Z" } });
    expect(specProblems("ReferralOverview", during)).toEqual([]);
    const joined = await referrals({ offer }).setInviter(unit, early.id, inviter.name);
    expect(joined).toMatchObject({ open: true, offer: { name: "christmas" } });
    expect(specProblems("ReferralJoined", joined)).toEqual([]);

    clock = new Date("2027-01-04T00:00:00Z");
    const after = await referrals({ offer }).overview(unit, inviter.id);
    expect(after).toMatchObject({ enabled: false, offer: { name: "christmas" } });
    expect(await referrals({ offer }).lookup(unit, inviter.name)).toMatchObject({ open: false });
    await expect(referrals({ offer }).setInviter(unit, late.id, inviter.name)).rejects.toMatchObject({
      status: 409,
      message: "This invite offer has ended.",
    });

    // The friend who joined on Christmas Day moves five dollars after the offer ended: both still get their points.
    const outsider = await person();
    await send(early.id, outsider.address, 5n * DOLLAR);
    await referrals({ offer }).qualify();
    expect((await referral(early.id)).status).toBe("paid");
    expect((await referrals({ offer }).overview(unit, inviter.id)).points).toBe(100);
  });
});
