import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { otherNetworks, payableNetworks, payLink } from "../app/lib/receive.ts";

const fixture = (name) => JSON.parse(readFileSync(new URL(`../../../spec/fixtures/${name}`, import.meta.url), "utf8"));
const { sources } = fixture("deposit.sources.json");
const routes = (list) => list.map((source) => `${source.token}:${source.chain}`);

test("adding from a wallet offers dollars only, never the old wallet's network", () => {
  const offered = otherNetworks(sources);
  assert.ok(offered.length > 0);
  assert.ok(offered.every((source) => source.group === "dollars" && source.available));
  assert.ok(!routes(offered).includes("usdc:near"));
  assert.ok(!routes(offered).includes("usdc:solana"), "that one uses the account's own address");
  assert.deepEqual(routes(offered), [...routes(offered)].sort((a, b) => a.split(":")[0].localeCompare(b.split(":")[0])));
});

test("a payer is never offered a network that cannot reach a dollar account", () => {
  const request = fixture("request.public.json");
  const offered = routes(payableNetworks(request.sources, request.amount));
  assert.ok(offered.includes("usdc:base"));
  assert.ok(!offered.includes("usdc:near"));
  assert.ok(!offered.includes("usdc:solana"));
});

test("a payer is not offered a network whose minimum is above the amount asked", () => {
  const request = fixture("request.public.json");
  assert.ok(routes(payableNetworks(request.sources, "1200.00")).includes("usdt:tron"));
  assert.ok(!routes(payableNetworks(request.sources, "20.00")).includes("usdt:tron"));
});

test("a pay link opens on this site, whichever host the API names", () => {
  const request = fixture("request.created.json");
  assert.equal(payLink(request, "https://fliq.cash"), "https://fliq.cash/pay/frank/7f3a");
  const local = { ...request, link: "http://localhost:3000/pay/frank/7f3a" };
  assert.equal(payLink(local, "https://fliq.cash"), "https://fliq.cash/pay/frank/7f3a");
});
