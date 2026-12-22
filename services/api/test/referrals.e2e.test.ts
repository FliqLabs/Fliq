import { randomBytes } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { listActivity } from "../apps/api/src/activity.js";
import { loadConfig } from "../apps/api/src/config.js";
import { createDatabase, unitOf } from "../apps/api/src/db.js";
import {
  JOIN_WINDOW_MS,
  REWARD_PARTY,
  createReferrals,
  memoFor,
  referralConfigFrom,
} from "../apps/api/src/referrals.js";
import type { AutopayWallets } from "../apps/api/src/vault-autopay.js";
import type { LandedState } from "../packages/wallet/index.js";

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
  const alerts: string[] = [];

  type Chain = {
    treasury: bigint;
    signed: { to: string; units: bigint; memo: string; signature: string }[];
    states: Map<string, LandedState>;
  };
  let chain: Chain;
  const wallets: AutopayWallets = {
    signTreasurySend: async (to, units, memo) => {
      const signature = `sig${chain.signed.length + 1}${suffix}`;
      chain.signed.push({ to, units, memo, signature });
      return { signature, wire: `wire-${signature}`, lastValidBlockHeight: 1000n };
    },
    treasuryBalance: async () => chain.treasury,
    findTreasuryMemo: async () => null,
    broadcast: async (wire) => {
      const signature = wire.replace(/^wire-/, "");
      if (!chain.states.has(signature)) chain.states.set(signature, "confirmed");
    },
    signatureState: async (signature) => ({ state: chain.states.get(signature) ?? "pending", error: null }),
  };

  const plan = referralConfigFrom({
    FLIQ_REFERRALS: "on",
    FLIQ_REFERRAL_DAILY_CAP: "2",
    FLIQ_REFERRAL_LIFETIME_CAP: "3",
    FLIQ_REFERRAL_DAILY_BUDGET_USD: "50.00",
  });
  const referrals = (overrides: Partial<typeof plan> = {}) =>
    createReferrals({
      unit,
      config,
      referrals: { ...plan, ...overrides },
      wallets,
      alert: (message) => alerts.push(message),
      now: () => clock,
      settleChecks: 1,
      settleCheckMs: 1,
    });

  let count = 0;
  async function person(options: { createdAt?: Date; wallet?: boolean } = {}) {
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
    if (options.wallet !== false)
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
  const rewardsOf = (referralId: string) =>
    db.referralReward.findMany({ where: { referralId }, orderBy: { role: "asc" } });

  async function invited(inviter: { id: string; name: string }) {
    const friend = await person();
    await referrals().setInviter(unit, friend.id, inviter.name);
    return friend;
  }

  beforeEach(() => {
    alerts.length = 0;
    chain = { treasury: 100n * DOLLAR, signed: [], states: new Map() };
  });

  afterAll(async () => {
    await db.referralReward.deleteMany({ where: { userId: { in: userIds } } });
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
    expect(before).toMatchObject({
      enabled: true,
      code: inviter.name,
      link: `https://fliq.cash/i/${inviter.name}`,
      invited: 0,
    });
    expect(await referrals().lookup(unit, inviter.name)).toMatchObject({
      name: inviter.name,
      friend_usd: "1.00",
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
    await expect(referrals().setInviter(unit, friend.id, inviter.name)).rejects.toMatchObject({
      status: 409,
    });

    const after = await referrals().overview(unit, inviter.id);
    expect(after.invited).toBe(1);
    expect(after.friends[0]).toMatchObject({ name: friend.name, status: "joined", earned_usd: "0.00" });
    expect((await referrals().overview(unit, friend.id)).inviter).toMatchObject({ name: inviter.name });
  });

  it("refuses a code on an account older than a week", async () => {
    const inviter = await person();
    const old = await person({ createdAt: new Date(clock.getTime() - JOIN_WINDOW_MS - 1) });
    await expect(referrals().setInviter(unit, old.id, inviter.name)).rejects.toMatchObject({ status: 409 });
    expect((await referrals().overview(unit, old.id)).can_set_inviter).toBe(false);
  });

  it("qualifies a friend on their first real move of five dollars, not on one to the inviter's circle", async () => {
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
    expect(await referral(friend.id)).toMatchObject({ status: "qualified", qualifiedBy: real.id });
    const rewards = await rewardsOf(friend.id);
    expect(rewards.map((row) => [row.role, row.userId, row.units, row.status, row.memo])).toEqual([
      ["friend", friend.id, DOLLAR, "due", memoFor(friend.id, "friend")],
      ["inviter", inviter.id, DOLLAR, "due", memoFor(friend.id, "inviter")],
    ]);
    expect(await referrals().qualify()).toEqual({ qualified: 0, expired: 0 });
    expect(await rewardsOf(friend.id)).toHaveLength(2);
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

  it("pays both sides once, shows it in activity, and counts it in the inviter's totals", async () => {
    const inviter = await person();
    const friend = await invited(inviter);
    const outsider = await person();
    await send(friend.id, outsider.address, 5n * DOLLAR, "confirmed", "cash_out");
    await referrals().qualify();
    const ours = (sent: { to: string }) => sent.to === friend.address || sent.to === inviter.address;
    await referrals().pay();
    expect(
      chain.signed
        .filter(ours)
        .map((sent) => [sent.to, sent.units, sent.memo])
        .sort(),
    ).toEqual(
      [
        [friend.address, DOLLAR, memoFor(friend.id, "friend")],
        [inviter.address, DOLLAR, memoFor(friend.id, "inviter")],
      ].sort(),
    );
    expect((await referral(friend.id)).status).toBe("paid");

    expect(await referrals().pay()).toEqual({});
    expect(chain.signed.filter(ours)).toHaveLength(2);

    const overview = await referrals().overview(unit, inviter.id);
    expect(overview).toMatchObject({ qualified: 1, earned_usd: "1.00", this_month_usd: "1.00" });
    expect(overview.friends[0]).toMatchObject({ status: "paid", earned_usd: "1.00" });
    const activity = await unit((tx) => listActivity(tx, config, friend.id, "all", 20, undefined));
    expect(activity.items.find((item) => item.party.name === REWARD_PARTY)).toMatchObject({
      kind: "transfer_in",
      status: "received",
      usd: "1.00",
    });
  });

  it("holds an inviter at the daily cap and stops them at the lifetime cap; friends are still paid", async () => {
    const inviter = await person();
    const outsider = await person();
    const friends = [];
    for (let i = 0; i < 4; i++) {
      const friend = await invited(inviter);
      await send(friend.id, outsider.address, 5n * DOLLAR);
      friends.push(friend);
    }
    await referrals().qualify();
    expect(await referrals().pay()).toEqual({ paid: 6, capped: 2 });
    const inviterRewards = await db.referralReward.findMany({
      where: { userId: inviter.id, role: "inviter" },
    });
    expect(inviterRewards.filter((row) => row.status === "paid")).toHaveLength(2);
    expect(inviterRewards.filter((row) => row.status === "due")).toHaveLength(2);

    clock = new Date(clock.getTime() + DAY);
    expect(await referrals().pay()).toEqual({ paid: 1, refused: 1 });
    clock = new Date(clock.getTime() - DAY);
  });

  it("waits when the treasury is short or the friend has no wallet yet, and says so once", async () => {
    const inviter = await person();
    const friend = await invited(inviter);
    const outsider = await person();
    await send(friend.id, outsider.address, 5n * DOLLAR);
    await referrals().qualify();
    chain.treasury = 0n;
    expect(await referrals().pay()).toEqual({ waiting: 2 });
    expect(alerts.filter((message) => message.includes("treasury is low"))).toHaveLength(1);
    chain.treasury = 100n * DOLLAR;
    expect(await referrals().pay()).toEqual({ paid: 2 });
  });

  it("does nothing while invites are off", async () => {
    const inviter = await person();
    const friend = await person();
    const off = referrals({ enabled: false });
    await expect(off.setInviter(unit, friend.id, inviter.name)).rejects.toMatchObject({ status: 503 });
    expect(await off.qualify()).toEqual({ qualified: 0, expired: 0 });
    expect(await off.pay()).toEqual({});
    expect((await off.overview(unit, inviter.id)).enabled).toBe(false);
  });
});
