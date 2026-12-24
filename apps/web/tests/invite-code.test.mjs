import assert from "node:assert/strict";
import test from "node:test";
import { parseInviteCode, points, wholeUsd } from "../app/lib/invite-code.ts";

test("a bare name, @name and mixed case all give the name", () => {
  assert.equal(parseInviteCode("frank"), "frank");
  assert.equal(parseInviteCode("  @Frank "), "frank");
  assert.equal(parseInviteCode("ada_o-1"), "ada_o-1");
});

test("invite links give the name in them", () => {
  assert.equal(parseInviteCode("https://fliq.cash/i/frank"), "frank");
  assert.equal(parseInviteCode("fliq.cash/i/Frank"), "frank");
  assert.equal(parseInviteCode("www.fliq.cash/i/frank/"), "frank");
  assert.equal(parseInviteCode("https://fliq.cash/i/frank?utm=x"), "frank");
  assert.equal(parseInviteCode("fliq://invite/frank"), "frank");
});

test("anything else is not a code", () => {
  assert.equal(parseInviteCode(""), null);
  assert.equal(parseInviteCode("@"), null);
  assert.equal(parseInviteCode("two words"), null);
  assert.equal(parseInviteCode("frank.near"), null);
  assert.equal(parseInviteCode("https://example.com/i/frank"), null);
  assert.equal(parseInviteCode("https://fliq.cash/pay/frank"), null);
  assert.equal(parseInviteCode("fliq://pay/frank"), null);
  assert.equal(parseInviteCode("a".repeat(65)), null);
});

test("reward words read plainly", () => {
  assert.equal(points(1), "1 point");
  assert.equal(points(1000), "1,000 points");
  assert.equal(wholeUsd("5.00"), "$5");
  assert.equal(wholeUsd("2.50"), "$2.50");
});
