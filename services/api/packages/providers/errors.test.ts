import { describe, expect, it } from "vitest";
import { providerReason } from "./errors";

describe("reading why a provider refused", () => {
  it("keeps the message and each listed field error", () => {
    const body = {
      status: "error",
      message: "Failed to validate payload",
      data: [{ field: "Amount", message: "too small" }],
    };
    expect(providerReason(JSON.stringify(body))).toBe("Failed to validate payload; Amount: too small");
  });

  it("keeps a field error Paycrest sends as one object", () => {
    const body = {
      status: "error",
      message: "Failed to validate payload",
      data: { field: "Source", message: "kyc.personDetails.fullName is required" },
    };
    expect(providerReason(JSON.stringify(body))).toBe(
      "Failed to validate payload; Source: kyc.personDetails.fullName is required",
    );
  });

  it("gives nothing for a body that is not JSON", () => {
    expect(providerReason("<html>")).toBeUndefined();
  });
});
