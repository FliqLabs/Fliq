// What an amount would grow to at today's yearly rate. The same arithmetic as EarnSimulator on the iPhone:
// it is a projection from the rate shown, nothing is promised.

export const SIM_AMOUNTS = [50, 100, 200, 500, 1_000, 2_000, 5_000, 10_000, 20_000, 50_000];

export const SIM_PERIODS = [
  { months: 1, label: "1m" },
  { months: 3, label: "3m" },
  { months: 12, label: "1y" },
  { months: 24, label: "2y" },
] as const;

/** Compound growth at the yearly rate for a number of months. */
export function grow(amount: number, apy: number, months: number) {
  return amount * Math.pow(1 + apy, months / 12);
}

/** The balance at each step along the way: four weekly points inside a month, otherwise one a month, up to 12. */
export function path(amount: number, apy: number, months: number) {
  if (months <= 1) return [1, 2, 3, 4].map((week) => amount * Math.pow(1 + apy, week / 52));
  const count = Math.min(12, months);
  return Array.from({ length: count }, (_, index) =>
    grow(amount, apy, Math.floor((months * (index + 1)) / count)),
  );
}

/** "8.38%" from "0.0838". */
export function percent(fraction: string | number) {
  const value = (Number(fraction) || 0) * 100;
  return `${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
}

/** What an amount earns in a year at the rate, before compounding, as the move screen shows it. */
export function yearly(amount: number, apy: number) {
  return amount * apy;
}
