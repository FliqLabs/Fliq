// A limited invite offer, as the API sends it on /referrals and /referrals/{code}. Older replies have no offer.

export type ReferralOffer = { name: string; ends_at: string };

const DAY_MS = 24 * 60 * 60_000;
// fliq is run from Lagos and the offer ends at the end of a Lagos day, so every visitor reads the same date.
const ZONE = "Africa/Lagos";

export function isChristmas(offer: ReferralOffer | null | undefined) {
  return offer?.name === "christmas";
}

/** "Christmas offer", or "Limited offer" for a name this page has no dress for. */
export function offerTitle(offer: ReferralOffer) {
  return isChristmas(offer) ? "Christmas offer" : "Limited offer";
}

export function offerEnded(offer: ReferralOffer | null | undefined, now: Date = new Date()) {
  if (!offer) return false;
  const ends = new Date(offer.ends_at).getTime();
  return Number.isFinite(ends) && ends <= now.getTime();
}

// The calendar day in Lagos, as a count of days, so "today" and "tomorrow" follow the date and not the hour.
function lagosDay(at: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(at)
    .reduce<Record<string, string>>((all, part) => ({ ...all, [part.type]: part.value }), {});
  return Math.round(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)) / DAY_MS);
}

/** "Ends 3 Jan", or a countdown in the last week: "Ends in 5 days", "Ends tomorrow", "Ends today". */
export function offerEndsLine(offer: ReferralOffer, now: Date = new Date()) {
  const ends = new Date(offer.ends_at);
  if (Number.isNaN(ends.getTime())) return "";
  if (ends.getTime() <= now.getTime()) return "Ended";
  const days = lagosDay(ends) - lagosDay(now);
  if (days <= 0) return "Ends today";
  if (days === 1) return "Ends tomorrow";
  if (days <= 7) return `Ends in ${days} days`;
  return `Ends ${new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, day: "numeric", month: "short" }).format(ends)}`;
}
