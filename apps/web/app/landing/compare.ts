export type Cell = "yes" | "not-listed" | "rate-only";

export type CompareRow = {
  label: string;
  fliq: Cell;
  grey: Cell;
  raenest: Cell;
  chipper: Cell;
  cleva: Cell;
};

export const checkedOn = "13 December 2026";

export const competitors = [
  { key: "grey", name: "Grey" },
  { key: "raenest", name: "Raenest" },
  { key: "chipper", name: "Chipper Cash" },
  { key: "cleva", name: "Cleva" },
] as const;

export const compareRows: CompareRow[] = [
  {
    label: "Hold dollars and cash out to Nigerian banks",
    fliq: "yes",
    grey: "yes",
    raenest: "yes",
    chipper: "yes",
    cleva: "yes",
  },
  {
    label: "Fee and rate shown before you confirm",
    fliq: "yes",
    grey: "yes",
    raenest: "yes",
    chipper: "rate-only",
    cleva: "not-listed",
  },
  {
    label: "Picks the best rate across several payout providers, after fees",
    fliq: "yes",
    grey: "not-listed",
    raenest: "not-listed",
    chipper: "not-listed",
    cleva: "not-listed",
  },
  {
    label: "Sign in with a passkey",
    fliq: "yes",
    grey: "not-listed",
    raenest: "not-listed",
    chipper: "not-listed",
    cleva: "not-listed",
  },
  {
    label: "AI agents can pay inside limits you set",
    fliq: "yes",
    grey: "not-listed",
    raenest: "not-listed",
    chipper: "not-listed",
    cleva: "not-listed",
  },
];

export const compareSources: { app: string; links: { label: string; href: string }[] }[] = [
  {
    app: "Grey",
    links: [
      {
        label: "Dollar balance and the rate and fee review step",
        href: "https://support.grey.co/en/articles/11901765-everything-you-need-to-know-about-your-grey-account",
      },
      {
        label: "Sending to Nigerian bank accounts",
        href: "https://support.grey.co/en/articles/5830101-how-to-send-money-to-nigeria",
      },
    ],
  },
  {
    app: "Raenest",
    links: [
      { label: "USD accounts", href: "https://www.raenest.com/" },
      {
        label: "Sending to Nigerian bank accounts",
        href: "https://help.raenest.com/en/articles/16163732-nigeria-fees-for-sending-receiving-money",
      },
      {
        label: "Fee, rate and amount shown before converting",
        href: "https://help.raenest.com/en/articles/13285320-conversion-fees-on-raenest",
      },
    ],
  },
  {
    app: "Chipper Cash",
    links: [
      {
        label: "USD wallet in Nigeria",
        href: "https://support.chippercash.com/en/articles/11121917-understanding-your-chipper-wallet-and-balances-usd-balance-card-balance",
      },
      {
        label: "Cash out to a naira bank account, with the rate shown",
        href: "https://support.chippercash.com/en/articles/6052125-nigeria-how-do-i-cash-out-from-my-usd-balance-to-a-naira-bank-account",
      },
    ],
  },
  {
    app: "Cleva",
    links: [
      { label: "Hold and spend in dollars", href: "https://www.getcleva.com/" },
      { label: "Bank transfer to Nigeria", href: "https://www.getcleva.com/pricing/transfers" },
    ],
  },
];
