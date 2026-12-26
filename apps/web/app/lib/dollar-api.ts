import { dollarMode } from "./dollar-flag";
import { dollarMock } from "./dollar-mock";
import { ApiError, fliqApi } from "./fliq-api";
import type { PlainActivityInput } from "./dollar-words";

// The dollar account the iPhone uses, as spec/openapi.yaml defines it. These endpoints are live on main and answer
// only when FLIQ_SOLANA_WALLETS is on in the API. With NEXT_PUBLIC_FLIQ_SOLANA_WALLETS=mock the screens use dollarMock.
export type DollarBalance = {
  usd: string;
  on_the_way_usd: string;
  home: { currency: "NGN" | "KES"; rate: string } | null;
};
export type MoneyWallet = { address: string; balance: string; can_receive: boolean };
export type WalletOptions = { challenge_id: string; options: Record<string, unknown> };
export type TopUpState = "created" | "paid_in" | "delivered" | "refunding" | "refunded" | "expired" | "failed";
export type BankTopUp = {
  topup_id: string;
  naira: string;
  usd: string;
  bank_name: string;
  account_number: string;
  account_name: string;
  pay_by: string;
  state?: TopUpState;
  // "review": the bank partner has the naira and is checking the payment before it sends the dollars.
  hold?: "review" | null;
  // Why the naira was sent back, when the partner says so: payer_mismatch or payer_unverified.
  refund_reason?: string | null;
};
export type TopUpIdentity = { full_name: string; birth_date: string; bvn?: string; nin?: string };
export type Person = { handle: string; display_name: string | null; photo_url: string | null };
export type FliqPerson = {
  near_account: string;
  display_name: string | null;
  photo_url: string | null;
  member_since: string;
};
export type RecentPerson = FliqPerson & { last_paid_at: string };
export type SavedBank = {
  recipient_id: string;
  account_name: string;
  bank_name: string;
  account_last4: string;
  bank?: { code: string; name: string };
  currency?: "NGN" | "KES" | "GHS" | "IDR" | "PHP";
  own?: boolean;
};
export type SendTo = { person: string } | { recipient_id: string };
export type Approval = { body: string; rp_id: string; credential_ids: string[] };
export type SendDraft = {
  send_id: string;
  to_name: string;
  usd: string;
  fee_usd: string;
  receive: { amount: string; currency: "USD" | "NGN" | "KES" | "USDC" | "USDT" };
  cash_out_id?: string | null;
  approval: Approval;
};
export type SendRenewal = { send_id: string; approval: Approval };
export type SendState = "sending" | "done" | "failed";
export type MoneySend = {
  send_id: string;
  kind: "send" | "cash_out" | "earn_in" | "earn_out";
  to: string;
  amount: string;
  state: "prepared" | "submitted" | "confirmed" | "failed";
  created_at: string;
};
export type DollarActivityItem = PlainActivityInput & {
  activity_id: string;
  at: string;
  party: PlainActivityInput["party"] & { near_account?: string | null; photo_url?: string | null };
};
export type DollarActivityPage = { items: DollarActivityItem[]; next_cursor: string | null };

export type DollarApi = {
  wallet(): Promise<MoneyWallet | null>;
  walletOptions(): Promise<WalletOptions>;
  createWallet(challengeId: string, credential: unknown): Promise<MoneyWallet>;
  balance(): Promise<DollarBalance>;
  activity(cursor?: string | null): Promise<DollarActivityPage>;
  bankTopUp(naira: string, identity?: TopUpIdentity): Promise<BankTopUp>;
  topUp(topUpId: string): Promise<BankTopUp>;
  findPeople(query: string): Promise<Person[]>;
  recentPeople(): Promise<RecentPerson[]>;
  lookupPerson(name: string): Promise<FliqPerson>;
  savedBanks(): Promise<SavedBank[]>;
  draftSend(to: SendTo, usd: string): Promise<SendDraft>;
  renewSend(sendId: string): Promise<SendRenewal>;
  approveSend(sendId: string, stamp: string): Promise<{ send_id: string; state: SendState }>;
  sendStatus(sendId: string): Promise<MoneySend>;
};

const json = (body?: unknown): RequestInit => ({
  method: "POST",
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const id = encodeURIComponent;

const live: DollarApi = {
  // 404 means the account has no dollar wallet yet, the only answer that is not an error here.
  wallet: async () => {
    try {
      return await fliqApi<MoneyWallet>("money/wallet");
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  },
  walletOptions: () => fliqApi<WalletOptions>("money/wallet/options", json()),
  createWallet: (challengeId, credential) =>
    fliqApi<MoneyWallet>("money/wallet", json({ challenge_id: challengeId, credential })),
  balance: () => fliqApi<DollarBalance>("balance"),
  activity: (cursor) =>
    fliqApi<DollarActivityPage>(`activity?limit=25${cursor ? `&cursor=${id(cursor)}` : ""}`),
  bankTopUp: (naira, identity) =>
    fliqApi<BankTopUp>("topups/bank", json(identity ? { naira, kyc: identity } : { naira })),
  topUp: (topUpId) => fliqApi<BankTopUp>(`topups/${id(topUpId)}`),
  findPeople: async (query) => (await fliqApi<{ items: Person[] }>(`people/find?q=${id(query)}`)).items,
  recentPeople: async () => (await fliqApi<{ items: RecentPerson[] }>("people/recent")).items,
  lookupPerson: (name) => fliqApi<FliqPerson>(`people/${id(name)}`),
  savedBanks: async () => (await fliqApi<{ items: SavedBank[] }>("recipients?plain=1")).items,
  draftSend: (to, usd) => fliqApi<SendDraft>("sends/dollars", json({ to, usd })),
  renewSend: (sendId) => fliqApi<SendRenewal>(`sends/${id(sendId)}/renew`, json()),
  approveSend: (sendId, stamp) =>
    fliqApi<{ send_id: string; state: SendState }>(`sends/${id(sendId)}/approve`, json({ stamp })),
  sendStatus: (sendId) => fliqApi<MoneySend>(`money/sends/${id(sendId)}`),
};

export const dollarApi: DollarApi = dollarMode === "mock" ? dollarMock : live;

// A fliq name from a full account such as tobi.fliq.near, the way sends and links name a person.
export const handleOf = (account: string) => account.split(".")[0];
