import { dollarMode } from "./dollar-flag";
import { fliqApi } from "./fliq-api";

// GET /earn and POST /earn/moves (spec/openapi.yaml, services/api/apps/api/src/earn.ts). A move is drafted like a
// dollar send, approved with POST /sends/{sendId}/approve and followed with GET /money/sends/{sendId}.
export type EarnProduct = {
  id: "kamino" | "jupiter";
  name: string;
  description: string;
  apy: string;
  supply_apy: string;
  rewards_apy: string;
  balance_usd: string;
  balance_known: boolean;
};
export type EarnOverview = {
  enabled: boolean;
  balance_usd: string;
  earned_usd: string;
  apy: string;
  per_day_usd: string;
  products: EarnProduct[];
};
export type EarnDirection = "in" | "out";
export type EarnMove = { product: EarnProduct["id"]; direction: EarnDirection; usd?: string; all?: boolean };
export type EarnDraft = {
  send_id: string;
  to_name: string;
  usd: string;
  fee_usd: string;
  receive: { amount: string; currency: string };
  approval: { body: string; rp_id: string; credential_ids: string[] };
};
export type EarnApproval = { send_id: string; state: "sending" | "done" | "failed" };
export type EarnSendState = { send_id: string; state: "prepared" | "submitted" | "confirmed" | "failed" };

export type EarnApi = {
  overview(): Promise<EarnOverview>;
  draftMove(move: EarnMove): Promise<EarnDraft>;
  approve(sendId: string, stamp: string): Promise<EarnApproval>;
  status(sendId: string): Promise<EarnSendState>;
};

const json = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });

const live: EarnApi = {
  overview: () => fliqApi<EarnOverview>("earn"),
  draftMove: (move) => fliqApi<EarnDraft>("earn/moves", json(move)),
  approve: (sendId, stamp) => fliqApi<EarnApproval>(`sends/${encodeURIComponent(sendId)}/approve`, json({ stamp })),
  status: (sendId) => fliqApi<EarnSendState>(`money/sends/${encodeURIComponent(sendId)}`),
};

// The sample build: two products at made-up rates, and moves that land at once.
function mock(): EarnApi {
  const rates = { kamino: 0.0838, jupiter: 0.0303 };
  const held = { kamino: 120_000_000, jupiter: 0 };
  let putIn = 118_800_000;
  let pending: { product: EarnProduct["id"]; units: number } | null = null;
  const usd = (units: number) => (Math.max(0, units) / 1_000_000).toFixed(2);
  return {
    async overview() {
      const total = held.kamino + held.jupiter;
      const weighted = total > 0 ? (held.kamino * rates.kamino + held.jupiter * rates.jupiter) / total : 0;
      const product = (id: EarnProduct["id"]): EarnProduct => ({
        id,
        name: id,
        description: "",
        apy: rates[id].toFixed(4),
        supply_apy: rates[id].toFixed(4),
        rewards_apy: "0.0000",
        balance_usd: usd(held[id]),
        balance_known: true,
      });
      return {
        enabled: true,
        balance_usd: usd(total),
        earned_usd: usd(total - putIn),
        apy: weighted.toFixed(4),
        per_day_usd: usd((total * weighted) / 365),
        products: [product("kamino"), product("jupiter")],
      };
    },
    async draftMove(move) {
      const now = held[move.product];
      const units = move.all ? now : Math.round(Number(move.usd ?? 0) * 1_000_000);
      const signed = move.direction === "in" ? units : -Math.min(units, now);
      pending = { product: move.product, units: signed };
      return {
        send_id: "sos_earn_demo",
        to_name: move.product,
        usd: usd(Math.abs(signed)),
        fee_usd: "0.00",
        receive: { amount: usd(Math.abs(signed)), currency: "USD" },
        approval: { body: "{}", rp_id: "fliq.cash", credential_ids: [] },
      };
    },
    async approve(sendId) {
      if (pending) {
        held[pending.product] += pending.units;
        putIn += pending.units;
        pending = null;
      }
      return { send_id: sendId, state: "done" };
    },
    async status(sendId) {
      return { send_id: sendId, state: "confirmed" };
    },
  };
}

export const earnApi: EarnApi = dollarMode === "mock" ? mock() : live;
