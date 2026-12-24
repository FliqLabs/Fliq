import { describeInstitution } from "../../../packages/providers/institutions/translate.js";
import type { Country, PayoutType } from "../../../packages/providers/types.js";

// Offered even when no enabled provider lists them, so the sandbox shows the institutions in spec/fixtures.
export const FEATURED_CODES: readonly string[] = ["058", "044", "999992", "mpesa"];

export const institutionName = (code: string): string => describeInstitution(code)?.name ?? code;
export const logoKeyFor = (code: string): string | null => describeInstitution(code)?.logoKey ?? null;
export const institutionType = (code: string): PayoutType => describeInstitution(code)?.type ?? "bank";

// The country an institution pays out in. The table first; else Paycrest's code names it, as in MOMORWPC (Rwanda)
// or paycrest:MOMORWPC. Nigerian only when neither says.
export function institutionCountry(code: string, known?: Country): Country {
  if (known) return known;
  const bare = code.replace(/^[a-z]+:/i, "").toUpperCase();
  const letters = /^[A-Z0-9]{4}([A-Z]{2})[A-Z0-9]{2,5}$/.exec(bare)?.[1];
  return letters && Object.values(COUNTRY_CODE).includes(letters as Country) ? (letters as Country) : "NG";
}

export const COUNTRY_CODE: Record<string, Country> = { ng: "NG", ke: "KE", gh: "GH", ug: "UG", tz: "TZ", rw: "RW", zm: "ZM", id: "ID", ph: "PH" };
