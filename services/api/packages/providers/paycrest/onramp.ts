import { createProviderHttp } from "../http";
import { jsonReader } from "../json";
import { FIAT_DECIMALS, toDecimalString, toUnits } from "../money";
import { PAYCREST_BASE_URL } from "./paycrest";

// Paycrest v2 on-ramp: naira paid by bank transfer becomes USDC delivered to an address on a network
// (docs.paycrest.io/openapi-v2.yaml, V2FiatSource and V2CryptoDestination, read 12 Dec 2026).
export type OnrampKyc = {
  fullName: string;
  birthDate: string;
  idDocument: { type: "BVN" | "nationalID"; number: string };
};

export type OnrampRequest = {
  reference: string;
  nairaMinor: bigint;
  recipient: { address: string; network: "base" | "solana" };
  refundAccount: { institutionCode: string; accountNumber: string; accountName: string };
  kyc: OnrampKyc;
};

export type OnrampOrder = {
  providerOrderId: string;
  rate: string;
  usdUnits: bigint;
  pay: { bankName: string; accountNumber: string; accountName: string; nairaMinor: bigint; validUntil: Date };
};

export type PaycrestOnramp = {
  createOrder(request: OnrampRequest): Promise<OnrampOrder>;
  // USDC the order delivers, from Paycrest's own record; null when the order is unknown.
  deliveredUnits(providerOrderId: string): Promise<bigint | null>;
};

const NAIRA_DECIMALS = FIAT_DECIMALS.NGN;
const USDC_DECIMALS = 6;

export function createPaycrestOnramp(options: {
  apiKey: string;
  baseUrl?: string;
  fetch?: typeof fetch;
}): PaycrestOnramp {
  const http = createProviderHttp({
    provider: "paycrest",
    baseUrl: options.baseUrl ?? PAYCREST_BASE_URL,
    maxConcurrent: 4,
    ...(options.fetch ? { fetch: options.fetch } : {}),
    authHeaders: () => ({ "API-Key": options.apiKey }),
  });

  return {
    async createOrder(request) {
      const read = jsonReader("paycrest", "createOrder");
      const response = await http.request({
        operation: "createOrder",
        method: "POST",
        path: "/v2/sender/orders",
        body: {
          amount: toDecimalString(request.nairaMinor, NAIRA_DECIMALS),
          amountIn: "fiat",
          reference: request.reference,
          source: {
            type: "fiat",
            currency: "NGN",
            country: "NG",
            refundAccount: {
              institution: request.refundAccount.institutionCode,
              accountIdentifier: request.refundAccount.accountNumber,
              accountName: request.refundAccount.accountName,
            },
            kyc: {
              entityType: "person",
              personDetails: {
                fullName: request.kyc.fullName,
                birthDate: request.kyc.birthDate,
                idDocument: { ...request.kyc.idDocument, issuerCountry: "NG" },
              },
            },
          },
          destination: {
            type: "crypto",
            currency: "USDC",
            recipient: { address: request.recipient.address, network: request.recipient.network },
          },
        },
      });
      const data = read.object(read.object(response.body, "body").data, "data");
      const account = read.object(data.providerAccount, "providerAccount");
      if (read.string(account, "currency") !== "NGN") throw read.fail("providerAccount.currency is not NGN");
      const rate = read.string(data, "rate");
      return {
        providerOrderId: read.string(data, "id"),
        rate,
        // Paycrest's amount is what the recipient receives, after its fees; the rate alone overstates it.
        usdUnits:
          typeof data.amount === "string"
            ? read.units(data, "amount", USDC_DECIMALS)
            : usdAt(request.nairaMinor, rate),
        pay: {
          bankName: read.string(account, "institution"),
          accountNumber: read.string(account, "accountIdentifier"),
          accountName: read.string(account, "accountName"),
          nairaMinor: read.units(account, "amountToTransfer", NAIRA_DECIMALS),
          validUntil: read.date(account, "validUntil"),
        },
      };
    },

    async deliveredUnits(providerOrderId) {
      const read = jsonReader("paycrest", "getOrder");
      const response = await http.request({
        operation: "getOrder",
        method: "GET",
        path: `/v2/sender/orders/${encodeURIComponent(providerOrderId)}`,
        acceptStatuses: [404],
      });
      if (response.status === 404) return null;
      return read.units(
        read.object(read.object(response.body, "body").data, "data"),
        "amount",
        USDC_DECIMALS,
      );
    },
  };
}

// What the naira buys at the order's rate, rounded down so the user is never promised more than arrives.
export function usdAt(nairaMinor: bigint, rate: string): bigint {
  const rateMicro = toUnits(rate, USDC_DECIMALS, "down");
  if (rateMicro <= 0n) return 0n;
  return (
    (nairaMinor * 10n ** BigInt(USDC_DECIMALS) * 10n ** BigInt(USDC_DECIMALS)) /
    (rateMicro * 10n ** BigInt(NAIRA_DECIMALS))
  );
}
