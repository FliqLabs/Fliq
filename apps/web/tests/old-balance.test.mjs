import assert from "node:assert/strict";
import test from "node:test";
import { movableUnits, moveOldBalance, OldBalanceError, usdOf } from "../app/lib/old-balance.ts";

const NOW = Date.parse("2026-12-24T12:00:00Z");
const usd = (amount) => BigInt(Math.round(amount * 1_000_000));

function setup({ vault = 10, loose = 0, minimum = usd(1), limitLeft = null, states = ["delivered"], ...over } = {}) {
  const calls = [];
  const send = {
    send_id: "snd_1",
    state: "awaiting",
    receives: "9.97",
    deposit: { address: "deposit", memo: null, expires_at: new Date(NOW + 10 * 60_000).toISOString() },
  };
  const deps = {
    funds: async () => ({ vault: usd(vault), loose: usd(loose), contract: "usdc" }),
    minimum: async () => minimum,
    limitLeft: async () => limitLeft,
    quote: async (amount) => (calls.push(`quote ${amount}`), send),
    withdraw: async (units) => void calls.push(`withdraw ${units}`),
    transfer: async (contract, to, units) => void calls.push(`transfer ${contract} ${to} ${units}`),
    status: async () => {
      calls.push("status");
      const state = states.shift() ?? "moving";
      if (state === "offline") throw new TypeError("Failed to fetch");
      return { ...send, state };
    },
    now: () => NOW,
    wait: async () => {},
    ...over,
  };
  return { calls, deps, send };
}

test("amounts round down to the cent, so a move never asks for more than there is", () => {
  assert.equal(movableUnits({ vault: 1_239_999n, loose: 0n }), 1_230_000n);
  assert.equal(movableUnits({ vault: 9_999n, loose: 0n }), 0n);
  assert.equal(usdOf(1_230_000n), "1.23");
  assert.equal(usdOf(50_000n), "0.05");
  assert.equal(usdOf(1_200_000_000n), "1200.00");
});

test("the move is quoted before anything leaves, then withdrawn, handed over and followed", async () => {
  const { calls, deps } = setup({ states: ["moving", "offline", "delivered"] });
  assert.deepEqual(await moveOldBalance(deps), { state: "done", usd: "9.97" });
  assert.deepEqual(calls, [
    "quote 10.00",
    "withdraw 10000000",
    "transfer usdc deposit 10000000",
    "status",
    "status",
    "status",
  ]);
});

test("money left outside by a stopped move is picked up, and only the rest is withdrawn", async () => {
  const partly = setup({ vault: 6, loose: 4 });
  await moveOldBalance(partly.deps);
  assert.deepEqual(partly.calls.slice(0, 3), ["quote 10.00", "withdraw 6000000", "transfer usdc deposit 10000000"]);
  const all = setup({ vault: 0, loose: 4 });
  await moveOldBalance(all.deps);
  assert.deepEqual(all.calls.slice(0, 2), ["quote 4.00", "transfer usdc deposit 4000000"]);
});

test("nothing moves when it can't finish", async () => {
  for (const options of [{ minimum: null }, { vault: 0.5 }, { limitLeft: usd(3) }]) {
    const { calls, deps } = setup(options);
    await assert.rejects(moveOldBalance(deps), OldBalanceError);
    assert.deepEqual(calls, []);
  }
  const refused = setup({ quote: async () => Promise.reject(new Error("no route")) });
  await assert.rejects(moveOldBalance(refused.deps), /no route/);
  assert.deepEqual(refused.calls, []);
  const memo = setup();
  memo.send.deposit.memo = "needed";
  await assert.rejects(moveOldBalance(memo.deps), OldBalanceError);
  assert.deepEqual(memo.calls, ["quote 10.00"]);
});

test("a failed withdrawal or an expired quote stops before the handover", async () => {
  const failed = setup({ withdraw: async () => Promise.reject(new Error("refused")) });
  await assert.rejects(moveOldBalance(failed.deps), /refused/);
  assert.ok(!failed.calls.some((call) => call.startsWith("transfer")));
  const late = setup();
  late.send.deposit.expires_at = new Date(NOW + 30_000).toISOString();
  await assert.rejects(moveOldBalance(late.deps), OldBalanceError);
  assert.ok(!late.calls.some((call) => call.startsWith("transfer")));
});

test("a returned move says so, and a slow one is reported as still moving", async () => {
  await assert.rejects(moveOldBalance(setup({ states: ["refunded"] }).deps), /came back/);
  assert.deepEqual(await moveOldBalance(setup({ states: [] }).deps), { state: "moving", usd: "9.97" });
});
