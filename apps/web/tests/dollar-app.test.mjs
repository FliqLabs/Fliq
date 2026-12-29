import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { dollarModeFrom } from "../app/lib/dollar-flag.ts";
import { CRYPTO_WORDS, dollars, plainActivity } from "../app/lib/dollar-words.ts";
import { base64url, stampChallenge, stampFrom } from "../app/lib/passkey-stamp.ts";
import { againAmount, bubbleStatus, counterparts, quickAmounts, thread, withRecent } from "../app/lib/dollar-threads.ts";
import { SendFailed, STAYS_FRESH_MS, sendDraft } from "../app/lib/dollar-send.ts";

test("the dollar app is off unless the flag says on or mock", () => {
  assert.equal(dollarModeFrom(undefined), "off");
  assert.equal(dollarModeFrom(""), "off");
  assert.equal(dollarModeFrom("false"), "off");
  assert.equal(dollarModeFrom(" TRUE "), "on");
  assert.equal(dollarModeFrom("1"), "on");
  assert.equal(dollarModeFrom("mock"), "mock");
});

test("the passkey challenge is the hex SHA-256 of the exact body, passed as text", async () => {
  const body = '{"type":"ACTIVITY_TYPE_SOL_SEND_TRANSACTION_V2","organizationId":"org"}';
  const challenge = new TextDecoder().decode(await stampChallenge(body));
  assert.equal(challenge, createHash("sha256").update(body).digest("hex"));
});

test("a passkey assertion becomes Turnkey's JSON stamp in base64url", () => {
  const bytes = (...values) => new Uint8Array(values).buffer;
  const stamp = stampFrom({
    rawId: bytes(251, 255),
    response: {
      authenticatorData: bytes(1, 2, 3),
      clientDataJSON: bytes(123, 125),
      signature: bytes(48, 68),
    },
  });
  assert.deepEqual(stamp, {
    authenticatorData: "AQID",
    clientDataJson: "e30",
    credentialId: "-_8",
    signature: "MEQ",
  });
  assert.equal(base64url(new Uint8Array([255, 255, 255])), "____");
});

test("activity reads as plain dollars", () => {
  const deposit = plainActivity({
    kind: "deposit",
    status: "received",
    party: { name: "Received from Base", institution: null },
    usd: "100",
  });
  assert.deepEqual(deposit, {
    title: "Added money",
    amount: "+$100.00",
    status: "Done",
    incoming: true,
    stopped: false,
  });
  const payout = plainActivity({
    kind: "payout",
    status: "pending",
    party: { name: "Ada Obi", institution: "GTBank" },
    usd: "1234.5",
  });
  assert.equal(payout.title, "To Ada Obi at GTBank");
  assert.equal(payout.amount, "−$1,234.50");
  assert.equal(payout.status, "On its way");
  const failed = plainActivity({
    kind: "transfer_out",
    status: "failed",
    party: { name: "bob.fliqaccount.near", institution: null },
    usd: "5",
  });
  assert.equal(failed.title, "To an account");
  assert.equal(failed.amount, "$5.00");
  assert.equal(dollars("abc"), "$0.00");
});

test("no activity wording ever names a chain, token or address", () => {
  const kinds = ["payout", "deposit", "transfer_in", "transfer_out", "refused"];
  const statuses = ["pending", "paid", "received", "sent", "refunded", "refused", "failed", "expired"];
  for (const kind of kinds) {
    for (const status of statuses) {
      const plain = plainActivity({
        kind,
        status,
        party: { name: "x.fliqaccount.near", institution: null },
        usd: "1",
      });
      assert.doesNotMatch(`${plain.title} ${plain.status}`, CRYPTO_WORDS, `${kind}/${status}`);
    }
  }
});

// Crypto is named on purpose only in the opt-in Add money choices, and on the screen the last one opens.
const CRYPTO_SCREENS = new Set(["from-wallet.tsx"]);
const ALLOWED_CRYPTO_COPY = new Set([
  "From a crypto wallet",
  "For people who already use crypto.",
  "Share a link. They pay from fliq or a crypto wallet.",
]);

test("the dollar screens show no crypto words", () => {
  const dir = new URL("../app/wallet/dollar/", import.meta.url);
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".tsx") && !CRYPTO_SCREENS.has(name))) {
    const source = readFileSync(new URL(file, dir), "utf8");
    const shown = [
      ...source.matchAll(/>([^<>{}]*[A-Za-z][^<>{}]*)</g),
      ...source.matchAll(/`([^`]*\s[^`]*)`/g),
    ].map((match) => match[1].replace(/\$\{[^}]*\}/g, " "));
    assert.ok(shown.length > 0, `${file} has no visible text to check`);
    for (const text of shown) {
      if (ALLOWED_CRYPTO_COPY.has(text.trim())) continue;
      assert.doesNotMatch(text, CRYPTO_WORDS, `${file}: "${text.trim()}"`);
    }
  }
});

const item = (id, minutes, kind, name, usd, status = "sent", institution = null) => ({
  activity_id: id,
  at: new Date(Date.UTC(2026, 11, 12, 10, minutes)).toISOString(),
  kind,
  status,
  party: { name, institution },
  usd,
});

test("activity groups into one thread per person or bank account, newest first", () => {
  const items = [
    item("a", 1, "transfer_out", "@Tolu", "20.00"),
    item("b", 5, "transfer_in", "@tolu", "5.00", "received"),
    item("c", 3, "payout", "Ada Obi", "40.00", "paid", "GTBank"),
    item("d", 2, "deposit", "From your bank", "100.00", "received"),
    item("e", 4, "payout", "Ada Obi", "10.00", "paid", "OPay"),
  ];
  const people = counterparts(items);
  assert.deepEqual(
    people.map((person) => [person.key, person.count]),
    [
      ["person:tolu", 2],
      ["bank:Ada Obi|OPay", 1],
      ["bank:Ada Obi|GTBank", 1],
    ],
  );
  assert.equal(people[0].name, "Tolu");
  const bubbles = thread(items, "person:tolu");
  assert.deepEqual(
    bubbles.map((bubble) => [bubble.id, bubble.mine]),
    [
      ["a", true],
      ["b", false],
    ],
  );
  assert.equal(bubbleStatus(bubbles[0]), "Delivered");
  assert.equal(bubbleStatus(bubbles[1]), "Received");
});

test("send again offers the last amount that went through, never one that failed or came in", () => {
  const items = [
    item("a", 1, "transfer_out", "@ada", "20.00"),
    item("b", 2, "transfer_out", "@ada", "35.5", "failed"),
    item("c", 3, "transfer_in", "@ada", "99.00", "received"),
  ];
  assert.equal(againAmount(thread(items, "person:ada")), "20.00");
  assert.equal(againAmount([]), null);
  assert.deepEqual(quickAmounts("20.00"), [
    { usd: "20.00", again: true },
    { usd: "5.00", again: false },
    { usd: "10.00", again: false },
    { usd: "50.00", again: false },
  ]);
  assert.equal(quickAmounts(null).length, 4);
  assert.ok(quickAmounts("12.00").every((quick, index) => index === 0 || !quick.again));
});

test("people are threaded by fliq name, and rows from no fliq person get no thread", () => {
  const rows = [
    { ...item("a", 1, "transfer_out", "Tobi Adeyemi", "5.00"), party: { name: "Tobi Adeyemi", institution: null, near_account: "tobi.fliq.near" } },
    { ...item("b", 2, "transfer_in", "someone", "1.00", "received"), party: { name: "someone", institution: null, near_account: null } },
  ];
  const people = counterparts(rows);
  assert.deepEqual(people.map((person) => [person.key, person.name, person.handle]), [["person:tobi", "Tobi Adeyemi", "tobi"]]);
  const merged = withRecent(people, [
    { near_account: "tobi.fliq.near", display_name: "Tobi", last_paid_at: "2026-01-01T00:00:00Z" },
    { near_account: "ada.fliq.near", display_name: null, last_paid_at: "2026-01-02T00:00:00Z" },
  ]);
  assert.deepEqual(merged.map((person) => person.key), ["person:tobi", "person:ada"]);
});

const approval = (body) => ({ body, rp_id: "fliq.cash", credential_ids: [] });
const draft = { send_id: "sos_1", to_name: "Tobi", usd: "5.00", fee_usd: "0.00", receive: { amount: "5.00", currency: "USD" }, approval: approval("first") };
const apiError = (status, code) => Object.assign(new Error(code), { status, code });

function fakeApi({ approve = [], statuses = ["confirmed"] } = {}) {
  const calls = [];
  return {
    calls,
    renewSend: async (id) => {
      calls.push("renew");
      return { send_id: id, approval: approval("renewed") };
    },
    approveSend: async (id, stamp) => {
      calls.push(`approve:${stamp}`);
      const next = approve.shift() ?? { send_id: id, state: "sending" };
      if (next instanceof Error) throw next;
      return next;
    },
    sendStatus: async (id) => {
      calls.push("status");
      return { send_id: id, state: statuses.shift() ?? "submitted" };
    },
  };
}
const deps = (api, now = 0) => ({ api, stamp: async (request) => request.body, now: () => now, wait: async () => {} });

test("a fresh draft is stamped as drafted and followed until it lands", async () => {
  const api = fakeApi();
  assert.equal(await sendDraft(draft, 0, deps(api, 1000)), "done");
  assert.deepEqual(api.calls, ["approve:first", "status"]);
});

test("an old draft is renewed before the passkey, and one that ran out is renewed and stamped once more", async () => {
  const stale = fakeApi();
  await sendDraft(draft, 0, deps(stale, STAYS_FRESH_MS + 1));
  assert.deepEqual(stale.calls, ["renew", "approve:renewed", "status"]);
  const expired = fakeApi({ approve: [apiError(410, "send_expired")] });
  await sendDraft(draft, 0, deps(expired));
  assert.deepEqual(expired.calls, ["approve:first", "renew", "approve:renewed", "status"]);
});

test("a refusal throws, a lost answer is looked up and never sent twice", async () => {
  await assert.rejects(sendDraft(draft, 0, deps(fakeApi({ approve: [apiError(422, "over_daily_limit")] }))), /over_daily_limit/);
  await assert.rejects(sendDraft(draft, 0, deps(fakeApi({ statuses: ["failed"] }))), SendFailed);
  const lost = fakeApi({ approve: [new TypeError("Failed to fetch")], statuses: ["submitted", "confirmed"] });
  assert.equal(await sendDraft(draft, 0, deps(lost)), "done");
  assert.deepEqual(lost.calls, ["approve:first", "status", "status"]);
  assert.equal(await sendDraft(draft, 0, deps(fakeApi({ statuses: [] }))), "sending");
});
