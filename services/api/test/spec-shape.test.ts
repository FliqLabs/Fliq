import { describe, expect, it } from "vitest";
import { specProblems } from "./spec-shape.js";

const person = { name: "olien", display_name: null, photo_url: null };
const terms = { friend_usd: "0.00", friend_points: 50, qualify_usd: "5.00" };

describe("spec shape check", () => {
  it("refuses the invite lookup reply the apps could not read (#478)", () => {
    expect(specProblems("ReferralJoined", { ...person, ...terms })).toContain("ReferralJoined.inviter: missing");
  });

  it("accepts the invite lookup reply the API sends now", () => {
    expect(specProblems("ReferralJoined", { inviter: person, ...person, ...terms })).toEqual([]);
  });

  it("names a wrong type", () => {
    expect(specProblems("ReferralJoined", { inviter: person, ...terms, friend_points: "50" })).toEqual([
      "ReferralJoined.friend_points: expected integer, got string",
    ]);
  });
});
