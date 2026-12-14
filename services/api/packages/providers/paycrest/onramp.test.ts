import { describe, expect, it } from "vitest";
import { ProviderError } from "../errors";
import { createPaycrestOnramp, usdAt } from "./onramp";

const REQUEST = {
  reference: "stu_1",
  nairaMinor: 1_376_320n,
  recipient: { address: "0x1111111111111111111111111111111111111111", network: "base" as const },
  refundAccount: { institutionCode: "GTBINGLA", accountNumber: "0123456789", accountName: "DARA OKONKWO" },
  kyc: {
    fullName: "DARA OKONKWO",
    birthDate: "1990-01-01",
    idDocument: { type: "BVN" as const, number: "12345678901" },
  },
};

const ACCOUNT = {
  institution: "GTBank",
  accountIdentifier: "0123456789",
  accountName: "PAYCREST",
  amountToTransfer: "13763.2",
  currency: "NGN",
  validUntil: "2026-10-29T08:12:00Z",
};

function onrampAnswering(account: Record<string, unknown>) {
  const sent: { url: string; body: unknown; headers: Headers }[] = [];
  const onramp = createPaycrestOnramp({
    apiKey: "test-key",
    baseUrl: "https://paycrest.test",
    fetch: async (url, init) => {
      sent.push({
        url: String(url),
        body: JSON.parse(String(init?.body)),
        headers: new Headers(init?.headers),
      });
      return new Response(
        JSON.stringify({
          status: "success",
          data: { id: "order-1", rate: "1376.32", providerAccount: account },
        }),
        { status: 201, headers: { "content-type": "application/json" } },
      );
    },
  });
  return { onramp, sent };
}

describe("Paycrest on-ramp", () => {
  it("rounds dollars down at the order's rate", () => {
    expect(usdAt(1_376_320n, "1376.32")).toBe(10_000_000n);
    expect(usdAt(1_376_319n, "1376.32")).toBe(9_999_992n);
    expect(usdAt(100n, "0")).toBe(0n);
  });

  it("asks for USDC on Base for naira paid in, with the payer's KYC and refund account", async () => {
    const { onramp, sent } = onrampAnswering(ACCOUNT);
    const order = await onramp.createOrder(REQUEST);
    expect(sent[0]?.url).toBe("https://paycrest.test/v2/sender/orders");
    expect(sent[0]?.headers.get("API-Key")).toBe("test-key");
    expect(sent[0]?.body).toEqual({
      amount: "13763.2",
      amountIn: "fiat",
      reference: "stu_1",
      source: {
        type: "fiat",
        currency: "NGN",
        country: "NG",
        refundAccount: {
          institution: "GTBINGLA",
          accountIdentifier: "0123456789",
          accountName: "DARA OKONKWO",
        },
        kyc: {
          entityType: "person",
          personDetails: {
            fullName: "DARA OKONKWO",
            birthDate: "1990-01-01",
            idDocument: { type: "BVN", number: "12345678901", issuerCountry: "NG" },
          },
        },
      },
      destination: {
        type: "crypto",
        currency: "USDC",
        recipient: { address: "0x1111111111111111111111111111111111111111", network: "base" },
      },
    });
    expect(order).toEqual({
      providerOrderId: "order-1",
      rate: "1376.32",
      usdUnits: 10_000_000n,
      pay: {
        bankName: "GTBank",
        accountNumber: "0123456789",
        accountName: "PAYCREST",
        nairaMinor: 1_376_320n,
        validUntil: new Date("2026-10-29T08:12:00Z"),
      },
    });
  });

  it("refuses an account to pay in another currency", async () => {
    const { onramp } = onrampAnswering({ ...ACCOUNT, currency: "KES" });
    await expect(onramp.createOrder(REQUEST)).rejects.toBeInstanceOf(ProviderError);
  });
});
