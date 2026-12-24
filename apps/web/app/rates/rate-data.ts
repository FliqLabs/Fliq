import { useQueries } from "@tanstack/react-query";
import { currencies } from "../landing/currencies";
import { CORRIDORS, type Corridor, withTimeout } from "../lib/corridors";
import { ApiError, fliqApi } from "../lib/fliq-api";

/* These types mirror components["schemas"] in spec/ts/openapi.ts. Keep them in step with the spec. */

type ReferenceRate = { source: string; rate: number };

export type Rate = {
  token: string;
  currency: string;
  /** Local currency per 1 token, after fees */
  rate: number;
  rate_before_fees: number;
  provider: string;
  providers_quoting: number;
  spread: number;
  official?: ReferenceRate;
  p2p?: ReferenceRate;
  change_24h?: number;
  fetched_at: string;
};

type ProviderRate = {
  provider: string;
  status: "live" | "stale" | "paused";
  rate: number | null;
  rate_before_fees: number | null;
  fee: number | null;
  fee_percent: number | null;
  receive: number | null;
  eta_seconds: number | null;
  on_time_percent: number | null;
  updated_at: string | null;
  not_offered_reason: string | null;
};

export type RateBoard = {
  token: string;
  currency: string;
  amount: string;
  best: string | null;
  fetched_at: string;
  providers: ProviderRate[];
};

export type HistoryRange = "24h" | "7d" | "30d";

export type RateHistory = {
  token: string;
  currency: string;
  range: HistoryRange;
  interval_seconds: number;
  points: {
    timestamp?: string;
    time?: string;
    at?: string;
    rate?: number;
    best_rate?: number;
    best?: number;
  }[];
};

export const rateKey = (code: string) => ["public-rate", "usdc", code];

export function payoutCurrency(code: string) {
  return currencies.find((currency) => currency.code === code);
}

/* The API answers invalid_request for a currency it publishes no rate for. A no_route answer is a
   temporary lack of provider capacity. */
export function isRateNotPublished(error: unknown) {
  return error instanceof ApiError && error.code === "invalid_request";
}

export function isRetryable(error: unknown) {
  return !(error instanceof ApiError) || error.status >= 500;
}

export function providerName(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export function formatTime(value: string | null, corridor: Corridor) {
  if (!value || Number.isNaN(Date.parse(value))) return "Unavailable";
  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: corridor.timeZone,
  }).format(new Date(value));
}

export function useCorridorRates() {
  return useQueries({
    queries: CORRIDORS.map((corridor) => ({
      queryKey: rateKey(corridor.code),
      queryFn: () => fliqApi<Rate>(`rates/usdc/${corridor.code}`, withTimeout()),
      staleTime: 10_000,
      refetchInterval: 60_000,
      retry: false,
    })),
  }).map(({ data, isPending, error }, index) => ({
    corridor: CORRIDORS[index],
    rate: data,
    isPending,
    error,
  }));
}
