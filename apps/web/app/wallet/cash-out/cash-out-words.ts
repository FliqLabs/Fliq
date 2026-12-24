/* Plain facts and words for cash-outs. No imports, so the node tests can load it as it is. */

export type CashOutCountry = {
  /** The API's country code, as GET /institutions and POST /accounts/verify take it. */
  code: "ng" | "ke" | "gh" | "ug" | "tz" | "rw" | "zm";
  name: string;
  flag: string;
  currency: "NGN" | "KES" | "GHS" | "UGX" | "TZS" | "RWF" | "ZMW";
  currencyName: string;
  symbol: string;
  decimals: number;
  /** Shortest and longest account or phone number the country takes. */
  digits: [number, number];
};

// Every country the iPhone cashes out to (apps/ios Domain/Directory.swift), in the same order.
export const CASH_OUT_COUNTRIES: CashOutCountry[] = [
  { code: "ng", name: "Nigeria", flag: "🇳🇬", currency: "NGN", currencyName: "Naira", symbol: "₦", decimals: 0, digits: [10, 10] },
  { code: "ke", name: "Kenya", flag: "🇰🇪", currency: "KES", currencyName: "Kenyan shilling", symbol: "KSh ", decimals: 0, digits: [10, 14] },
  { code: "gh", name: "Ghana", flag: "🇬🇭", currency: "GHS", currencyName: "Ghanaian cedi", symbol: "GH₵", decimals: 2, digits: [9, 16] },
  { code: "ug", name: "Uganda", flag: "🇺🇬", currency: "UGX", currencyName: "Ugandan shilling", symbol: "USh ", decimals: 0, digits: [9, 12] },
  { code: "tz", name: "Tanzania", flag: "🇹🇿", currency: "TZS", currencyName: "Tanzanian shilling", symbol: "TSh ", decimals: 0, digits: [9, 16] },
  { code: "rw", name: "Rwanda", flag: "🇷🇼", currency: "RWF", currencyName: "Rwandan franc", symbol: "FRw ", decimals: 0, digits: [9, 12] },
  { code: "zm", name: "Zambia", flag: "🇿🇲", currency: "ZMW", currencyName: "Zambian kwacha", symbol: "ZK", decimals: 2, digits: [9, 12] },
];

export function countryByCode(code: string | null | undefined) {
  return CASH_OUT_COUNTRIES.find((country) => country.code === code?.toLowerCase());
}

export function countryByCurrency(currency: string | null | undefined) {
  return CASH_OUT_COUNTRIES.find((country) => country.currency === currency?.toUpperCase());
}

/** Nigeria's bank reference is the NIP session ID; everywhere else it is the payout partner's reference. */
export function referenceLabel(currency: string) {
  return currency.toUpperCase() === "NGN" ? "NIP session ID" : "Payout reference";
}

/**
 * error.max_amount on a 422 no_route: the most a payout partner takes right now. The spec sends USDC base units
 * ("36000000" is $36); a decimal string is read as dollars. Null when it is missing, zero or unreadable.
 */
export function partnerMostUsd(maxAmount: unknown): string | null {
  if (typeof maxAmount !== "string") return null;
  const text = maxAmount.trim();
  let cents: bigint;
  if (/^\d+$/.test(text)) cents = BigInt(text) / 10_000n;
  else if (/^\d+\.\d+$/.test(text)) {
    const [whole, fraction] = text.split(".");
    cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0").slice(0, 2));
  } else return null;
  if (cents <= 0n) return null;
  return `${cents / 100n}.${String(cents % 100n).padStart(2, "0")}`;
}

/** amount_out_minor is in the currency's hundredths: "1234500" is 12345.00. */
export function fromMinor(minor: string) {
  if (!/^\d+$/.test(minor)) return null;
  const padded = minor.padStart(3, "0");
  return `${padded.slice(0, -2)}.${padded.slice(-2)}`;
}

export type CashOutState =
  | "created"
  | "authorized"
  | "funding"
  | "with_provider"
  | "paying_out"
  | "settled"
  | "refunding"
  | "refunded"
  | "failed"
  | "expired";

export type CashOutOutcome = "moving" | "paid" | "returning" | "returned" | "stopped";

export function outcomeOfCashOut(state: string): CashOutOutcome {
  if (state === "settled") return "paid";
  if (state === "refunding") return "returning";
  if (state === "refunded") return "returned";
  if (state === "failed" || state === "expired") return "stopped";
  return "moving";
}

export function isCashOutFinal(state: string) {
  const outcome = outcomeOfCashOut(state);
  return outcome === "paid" || outcome === "returned" || outcome === "stopped";
}

export type CashOutStep = { key: string; title: string; state: "done" | "now" | "wait" | "bad" };

const ORDER = ["created", "authorized", "funding", "with_provider", "paying_out", "settled"];

/** Three plain steps: approved, on its way to the account, landed. */
export function cashOutSteps(state: string, accountName: string): CashOutStep[] {
  const outcome = outcomeOfCashOut(state);
  const at = ORDER.indexOf(state);
  const stage = outcome === "paid" ? 3 : at >= 3 ? 2 : 1;
  const steps: CashOutStep[] = [
    { key: "approved", title: "You approved it", state: "done" },
    { key: "moving", title: `On its way to ${accountName}`, state: stage > 1 ? "done" : "now" },
    { key: "landed", title: `Landed with ${accountName}`, state: stage === 3 ? "done" : stage === 2 ? "now" : "wait" },
  ];
  if (outcome === "moving" || outcome === "paid") return steps;
  if (outcome === "returning") return [steps[0], { key: "back", title: "Sending it back to your balance", state: "now" }];
  if (outcome === "returned") return [steps[0], { key: "back", title: "Back in your balance", state: "done" }];
  return [steps[0], { key: "stopped", title: "It didn't go through", state: "bad" }];
}
