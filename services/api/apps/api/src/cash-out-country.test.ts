import { describe, expect, it } from "vitest";
import { institutionCountry } from "./institutions.js";
import { COUNTRY } from "./quotes.js";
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

  it("reads codes as /institutions lists them, with the provider in front", () => {
    expect(countryOfInstitution("paycrest:MOMORWPC")).toBe("RW");
    expect(countryOfInstitution("paycrest:MOMOUGPC")).toBe("UG");
    expect(institutionCountry("paycrest:AIRTZMPC")).toBe("ZM");
    expect(institutionCountry("paycrest:MTNNGHPC")).toBe("GH");
  });

  it("has a rate for every country fliq cashes out to", () => {
    for (const currency of ["ngn", "kes", "ghs", "ugx", "tzs", "rwf", "zmw"]) expect(COUNTRY).toHaveProperty(currency);
  });
});
