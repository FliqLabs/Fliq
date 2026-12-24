import { describe, expect, it } from "vitest";
import { memoryClicks, networkOf, referralOfferFrom } from "../apps/api/src/referrals.js";

describe("invite taps", () => {
  it("keys an IPv4 phone by its address and an IPv6 phone by its /64", () => {
    expect(networkOf("102.89.33.10")).toBe("102.89.33.10");
    expect(networkOf("::ffff:102.89.33.10")).toBe("102.89.33.10");
    // The same phone after iOS rotates its privacy address keeps the same key.
    expect(networkOf("2c0f:2a80:10:a1b2:9c3d:1e2f:3a4b:5c6d")).toBe("2c0f:2a80:10:a1b2::/64");
    expect(networkOf("2c0f:2a80:0010:a1b2::1")).toBe("2c0f:2a80:10:a1b2::/64");
    expect(networkOf("2c0f::1")).toBe("2c0f:0:0:0::/64");
  });

  it("hands a tap back once, and not after it expires", async () => {
    let clock = new Date("2026-12-24T10:00:00Z");
    const clicks = memoryClicks(() => clock);
    await clicks.put("k", "frank", 60);
    expect(await clicks.take("k")).toBe("frank");
    expect(await clicks.take("k")).toBeNull();
    await clicks.put("k", "frank", 60);
    clock = new Date(clock.getTime() + 61_000);
    expect(await clicks.take("k")).toBeNull();
  });

  it("reads a limited offer from its name and end time, and ignores a half-set or mistyped one", () => {
    expect(
      referralOfferFrom({ FLIQ_REFERRAL_OFFER: "Christmas", FLIQ_REFERRAL_OFFER_ENDS_AT: "2027-01-03T23:59:59+01:00" }),
    ).toEqual({ name: "christmas", endsAt: new Date("2027-01-03T22:59:59Z") });
    expect(referralOfferFrom({})).toBeNull();
    expect(referralOfferFrom({ FLIQ_REFERRAL_OFFER: "christmas" })).toBeNull();
    expect(referralOfferFrom({ FLIQ_REFERRAL_OFFER: "christmas", FLIQ_REFERRAL_OFFER_ENDS_AT: "3 Jan" })).toBeNull();
    expect(referralOfferFrom({ FLIQ_REFERRAL_OFFER_ENDS_AT: "2027-01-03T22:59:59Z" })).toBeNull();
  });
});
