import type { BankTopUp, DollarApi, DollarActivityItem, RecentPerson, SavedBank } from "./dollar-api";

const RATE = 1430;
const later = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const BANKS: SavedBank[] = [
  {
    recipient_id: "rcp_demo_gtb",
    account_name: "Ada Obi",
    bank_name: "GTBank",
    account_last4: "4821",
    currency: "NGN",
  },
  {
    recipient_id: "rcp_demo_opay",
    account_name: "Musa Bello",
    bank_name: "OPay",
    account_last4: "0093",
    currency: "NGN",
  },
];

const ACTIVITY: DollarActivityItem[] = [
  {
    activity_id: "act_demo_1",
    at: ago(12),
    kind: "payout",
    status: "paid",
    party: { name: "Ada Obi", institution: "GTBank" },
    usd: "40.00",
  },
  {
    activity_id: "act_demo_2",
    at: ago(90),
    kind: "transfer_in",
    status: "received",
    party: { name: "Tolu Ade", institution: null, near_account: "tolu.fliq.near" },
    usd: "25.00",
  },
  {
    activity_id: "act_demo_3",
    at: ago(300),
    kind: "deposit",
    status: "received",
    party: { name: "From your bank", institution: null, near_account: null },
    usd: "69.93",
  },
  {
    activity_id: "act_demo_4",
    at: ago(60 * 26),
    kind: "transfer_out",
    status: "sent",
    party: { name: "Tolu Ade", institution: null, near_account: "tolu.fliq.near" },
    usd: "20.00",
  },
  {
    activity_id: "act_demo_5",
    at: ago(60 * 24 * 6),
    kind: "payout",
    status: "paid",
    party: { name: "Ada Obi", institution: "GTBank" },
    usd: "40.00",
  },
  {
    activity_id: "act_demo_6",
    at: ago(60 * 24 * 9),
    kind: "transfer_out",
    status: "sent",
    party: { name: "Musa Bello", institution: null, near_account: "musa.fliq.near" },
    usd: "10.00",
  },
];

const PEOPLE = ["tolu", "ada", "musa", "tobi"];
const nameOf = (handle: string) => handle[0].toUpperCase() + handle.slice(1);
const RECENT: RecentPerson[] = [
  {
    near_account: "ada.fliq.near",
    display_name: "Ada Obi",
    photo_url: null,
    member_since: ago(60 * 24 * 90),
    last_paid_at: ago(60 * 24 * 20),
  },
];

function draftId() {
  return `snd_demo_${Math.random().toString(36).slice(2, 10)}`;
}

// A top-up is paid in about a minute after it is made, then lands, so the waiting screens can be walked.
const topUps = new Map<string, { topUp: BankTopUp; made: number }>();

export const dollarMock: DollarApi = {
  wallet: async () => ({ address: "demo", balance: "154.93", can_receive: true }),
  walletOptions: async () => ({ challenge_id: "chl_demo", options: {} }),
  createWallet: async () => ({ address: "demo", balance: "0.00", can_receive: true }),
  balance: async () => ({
    usd: "154.93",
    on_the_way_usd: "0.00",
    home: { currency: "NGN", rate: String(RATE) },
  }),
  activity: async () => ({ items: ACTIVITY, next_cursor: null }),
  bankTopUp: async (naira) => {
    const topUp: BankTopUp = {
      topup_id: `top_demo_${Math.random().toString(36).slice(2, 8)}`,
      naira: (Number(naira) + 150).toFixed(2),
      usd: (Number(naira) / RATE).toFixed(2),
      bank_name: "Providus Bank",
      account_number: "9900112233",
      account_name: "fliq / Demo User",
      pay_by: later(30),
      state: "created",
    };
    topUps.set(topUp.topup_id, { topUp, made: Date.now() });
    return topUp;
  },
  topUp: async (topUpId) => {
    const found = topUps.get(topUpId);
    if (!found) throw new Error("We couldn't find that top-up.");
    const seconds = (Date.now() - found.made) / 1000;
    return { ...found.topUp, state: seconds > 90 ? "delivered" : seconds > 45 ? "paid_in" : "created" };
  },
  findPeople: async (query) =>
    PEOPLE.filter((handle) => handle.startsWith(query.replace(/^@/, "").toLowerCase())).map((handle) => ({
      handle,
      display_name: nameOf(handle),
      photo_url: null,
    })),
  recentPeople: async () => RECENT,
  lookupPerson: async (name) => {
    const handle = name.split(".")[0].toLowerCase();
    if (!PEOPLE.includes(handle)) throw new Error("No one on fliq has that name.");
    return { near_account: `${handle}.fliq.near`, display_name: nameOf(handle), photo_url: null, member_since: ago(60 * 24 * 30) };
  },
  savedBanks: async () => BANKS,
  draftSend: async (to, usd) => {
    const bank =
      "recipient_id" in to ? BANKS.find((item) => item.recipient_id === to.recipient_id) : undefined;
    return {
      send_id: draftId(),
      to_name: bank ? `${bank.account_name}, ${bank.bank_name}` : `@${"person" in to ? to.person : ""}`,
      usd,
      fee_usd: bank ? "0.30" : "0.00",
      receive: bank
        ? { amount: String(Math.floor((Number(usd) - 0.3) * RATE)), currency: "NGN" }
        : { amount: usd, currency: "USD" },
      cash_out_id: bank ? "sco_demo" : null,
      approval: { body: JSON.stringify({ demo: true, usd }), rp_id: location.hostname, credential_ids: [] },
    };
  },
  renewSend: async (sendId) => ({
    send_id: sendId,
    approval: { body: JSON.stringify({ demo: true, renewed: true }), rp_id: location.hostname, credential_ids: [] },
  }),
  approveSend: async (sendId) => ({ send_id: sendId, state: "sending" }),
  sendStatus: async (sendId) => ({
    send_id: sendId,
    kind: "send",
    to: "demo",
    amount: "0",
    state: "confirmed",
    created_at: new Date().toISOString(),
  }),
};
