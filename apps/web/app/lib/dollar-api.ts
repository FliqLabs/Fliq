import { dollarMode } from "./dollar-flag";
import { dollarMock } from "./dollar-mock";
import { fliqApi } from "./fliq-api";
import type { PlainActivityInput } from "./dollar-words";

// Phase 2 endpoints (ADR 0002). None is on main yet: with NEXT_PUBLIC_FLIQ_SOLANA_WALLETS=mock the screens use dollarMock.
export type DollarBalance = {
  usd: string;
  on_the_way_usd: string;
  home: { currency: "NGN" | "KES"; rate: string } | null;
};
export type BankTopUp = {
  topup_id: string;
  naira: string;
  usd: string;
  bank_name: string;
  account_number: string;
  account_name: string;
  pay_by: string;
};
export type Person = { handle: string; display_name: string | null; photo_url: string | null };
export type SavedBank = {
  recipient_id: string;
  account_name: string;
  bank_name: string;
  account_last4: string;
  currency: "NGN" | "KES";
};
export type SendTo = { person: string } | { recipient_id: string };
export type Approval = { body: string; rp_id: string; credential_ids: string[] };
export type SendDraft = {
  send_id: string;
  to_name: string;
  usd: string;
  fee_usd: string;
  receive: { amount: string; currency: "USD" | "NGN" | "KES" };
  approval: Approval;
};
export type SendState = "sending" | "done" | "failed";
export type DollarActivityItem = PlainActivityInput & { activity_id: string; at: string };

export type DollarApi = {
  balance(): Promise<DollarBalance>;
  bankTopUp(naira: string): Promise<BankTopUp>;
  findPeople(query: string): Promise<Person[]>;
  savedBanks(): Promise<SavedBank[]>;
  draftSend(to: SendTo, usd: string): Promise<SendDraft>;
  approveSend(sendId: string, stamp: string): Promise<{ send_id: string; state: SendState }>;
  activity(): Promise<DollarActivityItem[]>;
};

const json = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });

const live: DollarApi = {
  balance: () => fliqApi<DollarBalance>("balance"),
  bankTopUp: (naira) => fliqApi<BankTopUp>("topups/bank", json({ naira })),
  findPeople: async (query) =>
    (await fliqApi<{ items: Person[] }>(`people/find?q=${encodeURIComponent(query)}`)).items,
  savedBanks: async () => (await fliqApi<{ items: SavedBank[] }>("recipients?plain=1")).items,
  draftSend: (to, usd) => fliqApi<SendDraft>("sends/dollars", json({ to, usd })),
  approveSend: (sendId, stamp) =>
    fliqApi<{ send_id: string; state: SendState }>(
      `sends/${encodeURIComponent(sendId)}/approve`,
      json({ stamp }),
    ),
  activity: async () => (await fliqApi<{ items: DollarActivityItem[] }>("activity?limit=25")).items,
};

export const dollarApi: DollarApi = dollarMode === "mock" ? dollarMock : live;
