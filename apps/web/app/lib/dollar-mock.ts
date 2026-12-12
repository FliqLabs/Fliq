import type { DollarApi, DollarActivityItem, SavedBank } from "./dollar-api";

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
    party: { name: "@tolu", institution: null },
    usd: "25.00",
  },
  {
    activity_id: "act_demo_3",
    at: ago(300),
    kind: "deposit",
    status: "received",
    party: { name: "From your bank", institution: null },
    usd: "69.93",
  },
  {
    activity_id: "act_demo_4",
    at: ago(60 * 26),
    kind: "transfer_out",
    status: "sent",
    party: { name: "@tolu", institution: null },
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
    party: { name: "@musa", institution: null },
    usd: "10.00",
  },
];

function draftId() {
  return `snd_demo_${Math.random().toString(36).slice(2, 10)}`;
}

export const dollarMock: DollarApi = {
  balance: async () => ({
    usd: "154.93",
    on_the_way_usd: "0.00",
    home: { currency: "NGN", rate: String(RATE) },
  }),
  bankTopUp: async (naira) => ({
    topup_id: "top_demo",
    naira,
    usd: (Number(naira) / RATE).toFixed(2),
    bank_name: "Providus Bank",
    account_number: "9900112233",
    account_name: "fliq / Demo User",
    pay_by: later(60),
  }),
  findPeople: async (query) =>
    ["tolu", "ada", "musa"]
      .filter((handle) => handle.startsWith(query.replace(/^@/, "").toLowerCase()))
      .map((handle) => ({
        handle,
        display_name: handle[0].toUpperCase() + handle.slice(1),
        photo_url: null,
      })),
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
        ? { amount: String(Math.floor((Number(usd) - 0.3) * RATE)), currency: bank.currency }
        : { amount: usd, currency: "USD" },
      approval: { body: JSON.stringify({ demo: true, usd }), rp_id: location.hostname, credential_ids: [] },
    };
  },
  approveSend: async (sendId) => ({ send_id: sendId, state: "done" }),
  activity: async () => ACTIVITY,
};
