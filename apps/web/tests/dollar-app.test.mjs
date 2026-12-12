import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { dollarModeFrom } from "../app/lib/dollar-flag.ts";
import { CRYPTO_WORDS, dollars, plainActivity } from "../app/lib/dollar-words.ts";
import { base64url, stampChallenge, stampFrom } from "../app/lib/passkey-stamp.ts";
import { againAmount, bubbleStatus, counterparts, quickAmounts, thread } from "../app/lib/dollar-threads.ts";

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

// The one place crypto is named on purpose: the last, opt-in Add money choice for people who already use it.
const ALLOWED_CRYPTO_COPY = new Set([
  "From a crypto wallet",
  "For people who already use crypto. Coming soon.",
]);

test("the dollar screens show no crypto words", () => {
  const dir = new URL("../app/wallet/dollar/", import.meta.url);
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".tsx"))) {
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
