import { describe, expect, it } from "vitest";
import { countryOfInstitution } from "./solana-wallet.js";

describe("the country a cash-out pays out in", () => {
  it("reads it from the bank table, a Paycrest code, or falls back to Nigeria", () => {
    expect(countryOfInstitution("058")).toBe("NG");
    expect(countryOfInstitution("GTBINGLA")).toBe("NG");
    expect(countryOfInstitution("SAFAKEPC")).toBe("KE");
    expect(countryOfInstitution("MOMOUGPC")).toBe("UG");
    expect(countryOfInstitution("TIGOTZPC")).toBe("TZ");
    expect(countryOfInstitution("AIRTRWPC")).toBe("RW");
    expect(countryOfInstitution("XXXXIDXX")).toBe("NG");
  });
});
