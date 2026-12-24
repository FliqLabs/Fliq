import assert from "node:assert/strict";
import { test } from "node:test";
import { SIM_AMOUNTS, SIM_PERIODS, grow, path, percent, yearly } from "../app/lib/earn-sim.ts";

const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

test("growth compounds at the yearly rate, like the iPhone", () => {
  close(grow(100, 0.0838, 12), 108.38);
  close(grow(100, 0.0838, 24), 100 * 1.0838 ** 2);
  close(grow(200, 0.05, 6), 200 * Math.sqrt(1.05));
  close(grow(100, 0, 12), 100);
});

test("a month is four weekly points, longer is one a month up to twelve", () => {
  const month = path(100, 0.0838, 1);
  assert.equal(month.length, 4);
  close(month[3], 100 * 1.0838 ** (4 / 52));
  assert.equal(path(100, 0.0838, 3).length, 3);
  const year = path(100, 0.0838, 12);
  assert.equal(year.length, 12);
  close(year[11], grow(100, 0.0838, 12));
  const two = path(100, 0.0838, 24);
  assert.equal(two.length, 12);
  close(two[0], grow(100, 0.0838, 2));
  close(two[11], grow(100, 0.0838, 24));
  for (let index = 1; index < two.length; index++) assert.ok(two[index] > two[index - 1]);
});

test("the steps and periods match the iPhone", () => {
  assert.deepEqual(SIM_AMOUNTS, [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000]);
  assert.deepEqual(SIM_PERIODS.map((period) => period.months), [1, 3, 12, 24]);
});

test("rates read as percents with two places", () => {
  assert.equal(percent("0.0838"), "8.38%");
  assert.equal(percent("0.03"), "3.00%");
  assert.equal(percent("nonsense"), "0.00%");
  close(yearly(1000, 0.0838), 83.8);
});
