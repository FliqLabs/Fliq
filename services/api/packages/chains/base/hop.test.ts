import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { createBaseHop } from "./hop";

const rpcUrl = "http://localhost:8545";

describe("Base hop", () => {
  it("derives its address from FLIQ_BASE_HOP_KEY, with or without 0x", () => {
    const key = generatePrivateKey();
    const address = privateKeyToAddress(key);
    expect(createBaseHop({ privateKey: key, rpcUrl }).address).toBe(address);
    expect(createBaseHop({ privateKey: ` ${key.slice(2)}\n`, rpcUrl }).address).toBe(address);
  });

  it("refuses a key that is not 32 bytes of hex", () => {
    expect(() => createBaseHop({ privateKey: "not-a-key", rpcUrl })).toThrow(/FLIQ_BASE_HOP_KEY/);
  });
});
