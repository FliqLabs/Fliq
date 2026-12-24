import type { DollarActivityItem } from "./dollar-api";

export type Counterpart = {
  key: string;
  name: string;
  kind: "person" | "bank";
  handle: string | null;
  bank: string | null;
  lastAt: string;
  count: number;
};

export type Bubble = {
  id: string;
  at: string;
  usd: string;
  mine: boolean;
  status: DollarActivityItem["status"];
};

const PEOPLE_KINDS = new Set<DollarActivityItem["kind"]>(["transfer_in", "transfer_out", "payout"]);
const STOPPED = new Set<DollarActivityItem["status"]>(["refused", "refunded", "failed", "expired"]);

// The fliq name behind a transfer. The API sends near_account; a null one is not a fliq person (an outside wallet,
// the old account, a reward), so it gets no thread. Rows without the field fall back to the name.
function handleFor(item: Pick<DollarActivityItem, "party">): string | null {
  const account = item.party.near_account;
  if (account === null) return null;
  if (account) return account.split(".")[0].toLowerCase();
  const name = item.party.name.trim().replace(/^@/, "").toLowerCase();
  return name || null;
}

export function counterpartKey(item: Pick<DollarActivityItem, "kind" | "party">): string | null {
  if (!PEOPLE_KINDS.has(item.kind)) return null;
  const name = item.party.name.trim();
  if (!name) return null;
  if (item.kind === "payout") return `bank:${name}|${item.party.institution ?? ""}`;
  const handle = handleFor(item);
  return handle ? `person:${handle}` : null;
}

export const personKey = (handle: string) => `person:${handle.replace(/^@/, "").toLowerCase()}`;

// People paid before who no longer show in the latest activity page, from GET /people/recent.
export function withRecent(
  people: Counterpart[],
  recent: { near_account: string; display_name: string | null; last_paid_at: string }[],
): Counterpart[] {
  const known = new Set(people.map((person) => person.key));
  const more = recent.flatMap((person) => {
    const handle = person.near_account.split(".")[0].toLowerCase();
    const key = personKey(handle);
    if (known.has(key)) return [];
    known.add(key);
    return [
      {
        key,
        name: person.display_name || handle,
        kind: "person" as const,
        handle,
        bank: null,
        lastAt: person.last_paid_at,
        count: 1,
      },
    ];
  });
  return [...people, ...more].sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1));
}

// Activity has no thread endpoint yet, so each person or bank account is grouped from the activity list.
export function counterparts(items: DollarActivityItem[]): Counterpart[] {
  const byKey = new Map<string, Counterpart>();
  for (const item of items) {
    const key = counterpartKey(item);
    if (!key) continue;
    const seen = byKey.get(key);
    if (seen) {
      seen.count += 1;
      if (item.at > seen.lastAt) seen.lastAt = item.at;
      continue;
    }
    const isBank = item.kind === "payout";
    const name = item.party.name.trim();
    byKey.set(key, {
      key,
      name: isBank ? name : name.replace(/^@/, ""),
      kind: isBank ? "bank" : "person",
      handle: isBank ? null : handleFor(item),
      bank: isBank ? item.party.institution : null,
      lastAt: item.at,
      count: 1,
    });
  }
  return [...byKey.values()].sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1));
}

export function thread(items: DollarActivityItem[], key: string): Bubble[] {
  return items
    .filter((item) => counterpartKey(item) === key && item.usd != null)
    .map((item) => ({
      id: item.activity_id,
      at: item.at,
      usd: item.usd as string,
      mine: item.kind !== "transfer_in",
      status: item.status,
    }))
    .sort((a, b) => (a.at < b.at ? -1 : 1));
}

// The amount last sent that went through, offered as "$X again".
export function againAmount(bubbles: Bubble[]): string | null {
  for (let index = bubbles.length - 1; index >= 0; index -= 1) {
    const bubble = bubbles[index];
    if (bubble.mine && !STOPPED.has(bubble.status) && Number(bubble.usd) > 0)
      return Number(bubble.usd).toFixed(2);
  }
  return null;
}

const PRESETS = ["5.00", "10.00", "20.00", "50.00"];

export function quickAmounts(again: string | null): { usd: string; again: boolean }[] {
  const rest = PRESETS.filter((usd) => usd !== again).map((usd) => ({ usd, again: false }));
  return again ? [{ usd: again, again: true }, ...rest.slice(0, 3)] : rest;
}

export function bubbleStatus(bubble: Bubble): string {
  if (STOPPED.has(bubble.status)) return "Didn't go through";
  if (bubble.status === "pending") return "On its way";
  return bubble.mine ? "Delivered" : "Received";
}
