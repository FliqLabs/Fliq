export type DollarMode = "off" | "on" | "mock";

export function dollarModeFrom(value: string | undefined): DollarMode {
  const typed = (value ?? "").trim().toLowerCase();
  if (typed === "mock") return "mock";
  return ["1", "true", "yes", "on"].includes(typed) ? "on" : "off";
}

// Next.js inlines NEXT_PUBLIC_ values at build time only when read by their literal name.
export const dollarMode = dollarModeFrom(process.env.NEXT_PUBLIC_FLIQ_SOLANA_WALLETS);
export const dollarAppOn = dollarMode !== "off";
