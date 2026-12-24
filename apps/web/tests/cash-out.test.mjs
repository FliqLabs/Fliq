import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { CRYPTO_WORDS } from "../app/lib/dollar-words.ts";
import { formatAmount } from "../app/lib/money.ts";
import {
  CASH_OUT_COUNTRIES,
  cashOutSteps,
  countryByCurrency,
  fromMinor,
  isCashOutFinal,
  partnerMostUsd,
  referenceLabel,
} from "../app/wallet/cash-out/cash-out-words.ts";

test("cash out reaches every country the iPhone pays", () => {
  assert.deepEqual(
    CASH_OUT_COUNTRIES.map((country) => country.currency),
    ["NGN", "KES", "GHS", "UGX", "TZS", "RWF", "ZMW"],
  );
  assert.equal(countryByCurrency("rwf")?.name, "Rwanda");
});

test("only Nigeria's bank reference is a NIP session ID", () => {
  assert.equal(referenceLabel("NGN"), "NIP session ID");
  for (const currency of ["KES", "GHS", "UGX", "TZS", "RWF", "ZMW"]) assert.equal(referenceLabel(currency), "Payout reference");
});

test("the partner's most reads from USDC base units, and from dollars if the API ever sends them", () => {
  assert.equal(partnerMostUsd("36000000"), "36.00");
  assert.equal(partnerMostUsd("36.5"), "36.50");
  assert.equal(partnerMostUsd("0"), null);
  assert.equal(partnerMostUsd(undefined), null);
  assert.equal(partnerMostUsd("-3"), null);
});

test("what lands reads in the account's own money", () => {
  assert.equal(fromMinor("1234500"), "12345.00");
  assert.equal(fromMinor("5"), "0.05");
  assert.equal(formatAmount("120000.00", "USh ", 0), "USh 120,000");
  assert.equal(formatAmount("12.5", "GH₵", 2), "GH₵12.50");
});

test("the tracker stops at a final state and never shows money words", () => {
  assert.equal(isCashOutFinal("paying_out"), false);
  assert.equal(isCashOutFinal("settled"), true);
  assert.equal(isCashOutFinal("refunded"), true);
  for (const state of ["created", "funding", "paying_out", "settled", "refunding", "refunded", "failed"]) {
    for (const step of cashOutSteps(state, "Ama Mensah")) assert.doesNotMatch(step.title, CRYPTO_WORDS);
  }
  assert.deepEqual(
    cashOutSteps("paying_out", "Ama").map((step) => step.state),
    ["done", "done", "now"],
  );
});

test("the cash-out screens name no network, token or payout partner, and use no em dash", () => {
  for (const file of [
    "app/wallet/cash-out/cash-out-flow.tsx",
    "app/wallet/cash-out/[cashOutId]/cash-out-tracker.tsx",
    "app/wallet/cash-out/cash-out-words.ts",
  ]) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    const shown = [...source.matchAll(/>([^<>{}]+)</g), ...source.matchAll(/title: [`"]([^`"]+)[`"]/g)].map((match) => match[1]);
    for (const text of shown) {
      assert.doesNotMatch(text, CRYPTO_WORDS, `${file}: ${text}`);
      assert.doesNotMatch(text, /paycrest|fliqpay/i, `${file}: ${text}`);
    }
    assert.doesNotMatch(source, /\u2014/, file);
  }
});
