import { describe, expect, it } from "vitest";
import { featuresFrom, flag } from "../apps/api/src/config.js";

describe("refactor feature flags", () => {
  it("are off when nothing is set, so production is unchanged", () => {
    expect(featuresFrom({})).toEqual({ solanaWallets: false, nearDepositsPaused: false });
  });

  it("turn on only for an explicit yes", () => {
    for (const on of ["1", "true", "TRUE", " yes ", "on"]) expect(flag(on)).toBe(true);
    for (const off of [undefined, "", "0", "false", "no", "off", "ture", "enabled"]) expect(flag(off)).toBe(false);
  });

  it("read each flag from its own variable", () => {
    expect(featuresFrom({ FLIQ_SOLANA_WALLETS: "1" })).toEqual({ solanaWallets: true, nearDepositsPaused: false });
    expect(featuresFrom({ FLIQ_NEAR_DEPOSITS_PAUSED: "true" })).toEqual({ solanaWallets: false, nearDepositsPaused: true });
  });
});
