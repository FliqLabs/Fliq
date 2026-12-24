import assert from "node:assert/strict";
import test from "node:test";
import { isMember, leftShare, points, sendsLine, shortDate } from "../app/lib/plan-words.ts";

const free = { plan: "free", pending: false, covered_sends: 5, covered_sends_left: 3 };
const plus = { plan: "plus", pending: false, covered_sends: 50, covered_sends_left: 47 };

test("a Plus payment that is still landing already reads as a member", () => {
  assert.equal(isMember(free), false);
  assert.equal(isMember({ ...free, pending: true }), true);
  assert.equal(isMember(plus), true);
});

test("the sends line names free sends on the free plan and covered ones on Plus", () => {
  assert.equal(sendsLine(free), "3 of 5 free sends left");
  assert.equal(sendsLine(plus), "47 of 50 covered sends left");
});

test("points read in plain words", () => {
  assert.equal(points(1), "1 point");
  assert.equal(points(1500), "1,500 points");
});

test("the bar never runs past full or below empty", () => {
  assert.equal(leftShare(free), 0.6);
  assert.equal(leftShare({ ...free, covered_sends: 0 }), 0);
  assert.equal(leftShare({ ...free, covered_sends_left: 9 }), 1);
});

test("dates are short, with the year only when it differs", () => {
  const now = new Date("2026-12-24T12:00:00Z");
  assert.equal(shortDate("2026-12-30T12:00:00Z", now), "30 Dec");
  assert.equal(shortDate("2027-01-23T12:00:00Z", now), "23 Jan 2027");
  assert.equal(shortDate("nope", now), "");
});
