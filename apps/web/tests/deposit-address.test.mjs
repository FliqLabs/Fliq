import assert from "node:assert/strict";
import { test } from "node:test";
import { addressRetired, SEND_ONCE, USED_UP } from "../app/lib/deposit-address.ts";

// 5 Dec: a second transfer to an address that had already taken one was swept by 1Click and lost.
test("an address nothing reached is still shown to send to", () => {
  assert.equal(addressRetired({ state: "waiting", used: false, received: null }), false);
  assert.equal(addressRetired({ state: "waiting" }), false);
});

test("an address is retired once anything reached it, whatever the server version", () => {
  for (const state of ["seen", "underpaid", "bridging", "landed", "refunded", "failed"]) {
    assert.equal(addressRetired({ state, received: null }), true, state);
  }
  assert.equal(addressRetired({ state: "waiting", used: true }), true);
  assert.equal(addressRetired({ state: "waiting", received: "15.04" }), true);
});

test("an expired address is never shown to send to either", () => {
  assert.equal(addressRetired({ state: "expired", used: false, received: null }), true);
});

test("the copy is plain, with no em dash", () => {
  assert.equal(SEND_ONCE, "Send once to this address. For another deposit, get a new address.");
  assert.equal(USED_UP, "Received. This address is used up.");
  for (const line of [SEND_ONCE, USED_UP]) assert.equal(line.includes("\u2014"), false);
});
