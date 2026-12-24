import { dollarMode } from "./dollar-flag";
import { ApiError } from "./fliq-api";

/* Cash out from the dollar balance to a bank or mobile money account, the way the iPhone does (PayFlow.draftCashOut).
   Shapes follow spec/openapi.yaml: GET /institutions, GET /rates/usdc/{currency}, POST /accounts/verify,
   GET and POST /recipients, POST /sends/dollars with a recipient_id, POST /sends/{id}/renew, POST /sends/{id}/approve
   and GET /money/cash-outs/{id}. */

export type CashOutInstitution = {
  code: string;
  name: string;
  type: "bank" | "mobile_money";
  country: string;
  logo_key: string | null;
};
export type CashOutRate = { currency: string; rate: number };
export type AccountLookup = { bank: string; number: string; country: string };
export type CheckedAccount = {
  bank: string;
  number: string;
  account_name: string;
  institution: string;
  name_verified?: boolean;
};
export type CashOutRecipient = {
  recipient_id: string;
  account_name: string;
  bank: { code: string; name: string; logo_key: string | null };
  account_last4: string;
  country?: string;
  currency?: string;
  bank_name?: string;
  own?: boolean;
  default?: boolean;
  created_at: string;
};
export type CashOutApproval = { body: string; rp_id: string; credential_ids: string[] };
export type CashOutDraft = {
  send_id: string;
  to_name: string;
  usd: string;
  fee_usd: string;
  receive: { amount: string; currency: string };
  cash_out_id?: string | null;
  approval: CashOutApproval;
};
export type CashOut = {
  cash_out_id: string;
  state: string;
  amount: string;
  total: string;
  currency: string;
  amount_out_minor: string;
  rate: string;
  fiat_reference: string | null;
  valid_until: string;
  created_at: string;
};

/** An API error that keeps error.max_amount, which the shared fliqApi helper drops. */
export class CashOutError extends ApiError {
  constructor(
    message: string,
    status: number,
    code: string | undefined,
    readonly maxAmount: string | undefined,
  ) {
    super(message, status, code);
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/fliq/${path}`, {
    ...init,
    headers: { ...(init?.body ? { "Content-Type": "application/json" } : {}), ...init?.headers },
    credentials: "same-origin",
  });
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const error = data?.error ?? {};
    const message = typeof error.message === "string" ? error.message : "Something went wrong. Try again.";
    const traceId = response.headers.get("x-trace-id");
    throw new CashOutError(
      response.status >= 500 && traceId ? `${message} Reference: ${traceId}` : message,
      response.status,
      typeof error.code === "string" ? error.code : undefined,
      typeof error.max_amount === "string" ? error.max_amount : undefined,
    );
  }
  return data as T;
}

const post = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });

export type CashOutApi = {
  institutions(country: string): Promise<CashOutInstitution[]>;
  rate(currency: string): Promise<CashOutRate>;
  verify(lookup: AccountLookup): Promise<CheckedAccount>;
  recipients(): Promise<CashOutRecipient[]>;
  saveRecipient(lookup: AccountLookup): Promise<CashOutRecipient>;
  draft(recipientId: string, usd: string): Promise<CashOutDraft>;
  renew(sendId: string): Promise<{ send_id: string; approval: CashOutApproval }>;
  approve(sendId: string, stamp: string): Promise<{ send_id: string; state: "sending" | "done" | "failed" }>;
  cashOut(cashOutId: string): Promise<CashOut>;
};

const live: CashOutApi = {
  institutions: async (country) =>
    (await call<{ items: CashOutInstitution[] }>(`institutions?country=${encodeURIComponent(country)}`)).items,
  rate: (currency) => call<CashOutRate>(`rates/usdc/${encodeURIComponent(currency.toLowerCase())}`),
  verify: (lookup) => call<CheckedAccount>("accounts/verify", post(lookup)),
  recipients: async () => (await call<{ items: CashOutRecipient[] }>("recipients?plain=1")).items,
  saveRecipient: (lookup) => call<CashOutRecipient>("recipients", post(lookup)),
  draft: (recipientId, usd) => call<CashOutDraft>("sends/dollars", post({ to: { recipient_id: recipientId }, usd })),
  renew: (sendId) => call(`sends/${encodeURIComponent(sendId)}/renew`, { method: "POST" }),
  approve: (sendId, stamp) => call(`sends/${encodeURIComponent(sendId)}/approve`, post({ stamp })),
  cashOut: (cashOutId) => call<CashOut>(`money/cash-outs/${encodeURIComponent(cashOutId)}`),
};

/* With NEXT_PUBLIC_FLIQ_SOLANA_WALLETS=mock the screens run on this, so they can be seen without an account. */
const MOCK_RATES: Record<string, number> = { ngn: 1458, kes: 128.5, ghs: 12.16, ugx: 3700, tzs: 2650, rwf: 1440, zmw: 26.4 };
const MOCK_CAP = 36;
const mockSaved: CashOutRecipient[] = [
  {
    recipient_id: "rcp_demo_gtb",
    account_name: "Ada Obi",
    bank: { code: "058", name: "GTBank", logo_key: "gtbank" },
    account_last4: "4821",
    country: "ng",
    currency: "NGN",
    bank_name: "GTBank",
    own: true,
    default: true,
    created_at: new Date().toISOString(),
  },
];
const mockStarted = new Map<string, number>();

const mock: CashOutApi = {
  institutions: async (country) =>
    country === "ng"
      ? [
          { code: "058", name: "GTBank", type: "bank", country, logo_key: "gtbank" },
          { code: "999992", name: "OPay", type: "bank", country, logo_key: "opay" },
        ]
      : [
          { code: `demo-${country}-momo`, name: "MTN Mobile Money", type: "mobile_money", country, logo_key: null },
          { code: `demo-${country}-airtel`, name: "Airtel Money", type: "mobile_money", country, logo_key: null },
          ...(["ke", "gh", "tz"].includes(country)
            ? [{ code: `demo-${country}-bank`, name: "Equity Bank", type: "bank" as const, country, logo_key: null }]
            : []),
        ],
  rate: async (currency) => ({ currency, rate: MOCK_RATES[currency.toLowerCase()] ?? 1 }),
  verify: async (lookup) => ({ ...lookup, account_name: "Ama Mensah", institution: "", name_verified: true }),
  recipients: async () => mockSaved,
  saveRecipient: async (lookup) => {
    const saved: CashOutRecipient = {
      recipient_id: `rcp_demo_${mockSaved.length}`,
      account_name: "Ama Mensah",
      bank: { code: lookup.bank, name: "MTN Mobile Money", logo_key: null },
      account_last4: lookup.number.slice(-4),
      country: lookup.country,
      currency: { ng: "NGN", ke: "KES", gh: "GHS", ug: "UGX", tz: "TZS", rw: "RWF", zm: "ZMW" }[lookup.country],
      created_at: new Date().toISOString(),
    };
    mockSaved.unshift(saved);
    return saved;
  },
  draft: async (recipientId, usd) => {
    if (Number(usd) > MOCK_CAP)
      throw new CashOutError(
        `The most a payout partner takes right now is $${MOCK_CAP}.`,
        422,
        "no_route",
        String(MOCK_CAP * 1_000_000),
      );
    const recipient = mockSaved.find((item) => item.recipient_id === recipientId) ?? mockSaved[0];
    const rate = MOCK_RATES[(recipient.country ?? "ng").toLowerCase()] ?? 1;
    return {
      send_id: `sos_demo_${Date.now()}`,
      to_name: recipient.account_name,
      usd,
      fee_usd: "0.25",
      receive: { amount: (Number(usd) * rate).toFixed(2), currency: recipient.currency ?? "NGN" },
      cash_out_id: `coo_demo_${recipient.currency ?? "NGN"}_${Date.now()}`,
      approval: { body: "{}", rp_id: "fliq.cash", credential_ids: [] },
    };
  },
  renew: async (sendId) => ({ send_id: sendId, approval: { body: "{}", rp_id: "fliq.cash", credential_ids: [] } }),
  approve: async (sendId) => ({ send_id: sendId, state: "sending" }),
  cashOut: async (cashOutId) => {
    const started = mockStarted.get(cashOutId) ?? Date.now();
    mockStarted.set(cashOutId, started);
    const seconds = (Date.now() - started) / 1000;
    const currency = cashOutId.split("_")[2] ?? "NGN";
    return {
      cash_out_id: cashOutId,
      state: seconds > 8 ? "settled" : seconds > 3 ? "paying_out" : "funding",
      amount: "20.00",
      total: "20.25",
      currency,
      amount_out_minor: String(Math.round(20 * (MOCK_RATES[currency.toLowerCase().slice(0, 3)] ?? 1) * 100)),
      rate: String(MOCK_RATES[currency.toLowerCase()] ?? 1),
      fiat_reference: seconds > 8 ? "100004261224153012345678901234" : null,
      valid_until: new Date(started + 30 * 60_000).toISOString(),
      created_at: new Date(started).toISOString(),
    };
  },
};

export const cashOutApi: CashOutApi = dollarMode === "mock" ? mock : live;
