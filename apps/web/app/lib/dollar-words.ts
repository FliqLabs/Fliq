export type PlainActivityInput = {
  kind: "payout" | "deposit" | "transfer_in" | "transfer_out" | "refused";
  status: "pending" | "paid" | "received" | "sent" | "refunded" | "refused" | "failed" | "expired";
  party: { name: string; institution: string | null };
  usd: string | null;
};

export type PlainActivity = {
  title: string;
  amount: string;
  status: string;
  incoming: boolean;
  stopped: boolean;
};

// Words a user of the dollar app should never see. Checked by the tests against every string these screens build.
export const CRYPTO_WORDS =
  /\b(near|usdc|usdt|vault|chain|network|address|gas|token|solana|base|wallet|crypto|intents)\b/i;

const STATUS: Record<PlainActivityInput["status"], string> = {
  pending: "On its way",
  paid: "Done",
  received: "Done",
  sent: "Done",
  refunded: "Returned to you",
  refused: "Stopped",
  failed: "Didn't go through",
  expired: "Didn't go through",
};

export function dollars(value: string | number) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "$0.00";
  return `$${Math.abs(amount).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function title(item: PlainActivityInput, incoming: boolean) {
  if (item.kind === "deposit") return "Added money";
  const who = CRYPTO_WORDS.test(item.party.name) ? (incoming ? "someone" : "an account") : item.party.name;
  if (item.kind === "payout")
    return item.party.institution ? `To ${who} at ${item.party.institution}` : `To ${who}`;
  return incoming ? `From ${who}` : `To ${who}`;
}

export function plainActivity(item: PlainActivityInput): PlainActivity {
  const incoming = item.kind === "deposit" || item.kind === "transfer_in";
  const stopped = ["refused", "refunded", "failed", "expired"].includes(item.status);
  const sign = stopped ? "" : incoming ? "+" : "−";
  return {
    title: title(item, incoming),
    amount: item.usd == null ? "" : `${sign}${dollars(item.usd)}`,
    status: STATUS[item.status],
    incoming,
    stopped,
  };
}
