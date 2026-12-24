import { dollarApi, type SendDraft, type SendState } from "./dollar-api";
import { dollarMode } from "./dollar-flag";
import { fliqApi } from "./fliq-api";

// GET /plan, POST /plan/plus and GET /referrals (spec/openapi.yaml, services/api/apps/api/src/plans.ts).
export type PlanOverview = {
  enabled: boolean;
  plan: "free" | "plus";
  covered_sends: number;
  covered_sends_left: number;
  resets_at: string | null;
  ends_at: string | null;
  pending: boolean;
  fee_usd: string;
  points: { balance: number; this_month: number; multiplier: number };
  plus: { price_usd: string; covered_sends: number; days: number; points_multiplier: number };
  free: { covered_sends: number; days: number };
  history: { points: number; kind: string; note: string | null; at: string }[];
};

// The payment that buys Plus: a dollar send to fliq, approved with the passkey like any send.
export type PlusPurchase = SendDraft & { plan_id: string };

export type Referrals = {
  enabled: boolean;
  code: string | null;
  link: string | null;
  inviter_points: number;
  friend_points: number;
  qualify_usd: string;
  window_days: number;
  invited: number;
  qualified: number;
  points: number;
  total_points: number;
};

export type PlanApi = {
  plan(): Promise<PlanOverview>;
  buyPlus(): Promise<PlusPurchase>;
  approve(draft: PlusPurchase, stamp: string): Promise<{ send_id: string; state: SendState }>;
  referrals(): Promise<Referrals>;
};

const live: PlanApi = {
  plan: () => fliqApi<PlanOverview>("plan"),
  buyPlus: () => fliqApi<PlusPurchase>("plan/plus", { method: "POST", body: "{}" }),
  approve: (draft, stamp) => dollarApi.approveSend(draft.send_id, stamp),
  referrals: () => fliqApi<Referrals>("referrals"),
};

// NEXT_PUBLIC_FLIQ_SOLANA_WALLETS=mock: a free account that can buy Plus, kept in memory for the tab.
const DAY_MS = 24 * 60 * 60_000;
let mockPlan: PlanOverview = {
  enabled: true,
  plan: "free",
  covered_sends: 5,
  covered_sends_left: 3,
  resets_at: new Date(Date.now() + 9 * DAY_MS).toISOString(),
  ends_at: null,
  pending: false,
  fee_usd: "0.20",
  points: { balance: 150, this_month: 50, multiplier: 1 },
  plus: { price_usd: "9.99", covered_sends: 50, days: 30, points_multiplier: 2 },
  free: { covered_sends: 5, days: 30 },
  history: [
    { points: 50, kind: "referral_inviter", note: "A friend you invited made their first move", at: new Date(Date.now() - 2 * DAY_MS).toISOString() },
    { points: 100, kind: "referral_friend", note: "Your first move on fliq", at: new Date(Date.now() - 40 * DAY_MS).toISOString() },
  ],
};

const mock: PlanApi = {
  plan: async () => mockPlan,
  buyPlus: async () => ({
    send_id: `sos_mock_${Date.now()}`,
    plan_id: `pln_mock_${Date.now()}`,
    to_name: "fliq Plus",
    usd: mockPlan.plus.price_usd,
    fee_usd: "0.00",
    receive: { amount: mockPlan.plus.price_usd, currency: "USD" },
    approval: { body: "{}", rp_id: location.hostname, credential_ids: [] },
  }),
  approve: async (draft) => {
    mockPlan = {
      ...mockPlan,
      plan: "plus",
      pending: false,
      covered_sends: mockPlan.plus.covered_sends,
      covered_sends_left: mockPlan.plus.covered_sends,
      resets_at: null,
      ends_at: new Date(Date.now() + mockPlan.plus.days * DAY_MS).toISOString(),
      points: { ...mockPlan.points, multiplier: mockPlan.plus.points_multiplier },
    };
    return { send_id: draft.send_id, state: "done" };
  },
  referrals: async () => ({
    enabled: true,
    code: "frank",
    link: "https://fliq.cash/i/frank",
    inviter_points: 50,
    friend_points: 100,
    qualify_usd: "5.00",
    window_days: 30,
    invited: 2,
    qualified: 1,
    points: 50,
    total_points: 150,
  }),
};

export const planApi: PlanApi = dollarMode === "mock" ? mock : live;
