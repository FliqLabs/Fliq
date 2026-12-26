"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ApiError, fliqApi } from "./fliq-api";
import { parseInviteCode } from "./invite-code";
import type { ReferralOffer } from "./offer";

// Shapes from spec/openapi.yaml: /referrals, /referrals/inviter, /referrals/inviter/match, /referrals/{code}.

export type ReferralPerson = {
  name: string | null;
  display_name: string | null;
  photo_url: string | null;
};

export type ReferralStatus = "joined" | "qualified" | "paid" | "refused" | "expired";

export type ReferralFriend = ReferralPerson & {
  status: ReferralStatus;
  joined_at: string;
  earned_usd: string;
  points: number;
};

export type ReferralOverview = {
  /** False when invites are off, and once a limited offer has ended. */
  enabled: boolean;
  /** A limited offer with its end time. Missing on replies from before the offer. */
  offer?: ReferralOffer | null;
  code: string | null;
  link: string | null;
  inviter_usd: string;
  friend_usd: string;
  inviter_points: number;
  friend_points: number;
  points: number;
  this_month_points: number;
  total_points: number;
  qualify_usd: string;
  window_days: number;
  invited: number;
  qualified: number;
  earned_usd: string;
  this_month_usd: string;
  friends: ReferralFriend[];
  inviter: ReferralPerson | null;
  can_set_inviter: boolean;
};

export type ReferralJoined = {
  inviter: ReferralPerson;
  friend_usd: string;
  friend_points: number;
  qualify_usd: string;
  offer?: ReferralOffer | null;
  /** False once a limited offer has ended. Missing means open. */
  open?: boolean;
};

export type ReferralMatch = { code: string | null };

export const referralsApi = {
  overview: () => fliqApi<ReferralOverview>("referrals"),
  lookup: (code: string) => fliqApi<ReferralJoined>(`referrals/${encodeURIComponent(code)}`),
  setInviter: (code: string) =>
    fliqApi<ReferralJoined>("referrals/inviter", { method: "PUT", body: JSON.stringify({ code }) }),
  match: () => fliqApi<ReferralMatch>("referrals/inviter/match", { method: "POST" }),
};

export const referralKeys = {
  overview: ["referrals"] as const,
  lookup: (code: string) => ["referral-code", code] as const,
};

export function shownName(person: ReferralPerson) {
  return person.display_name || (person.name ? `@${person.name}` : "A friend");
}

export function useReferrals() {
  return useQuery({ queryKey: referralKeys.overview, queryFn: referralsApi.overview });
}

const CHECK_DELAY_MS = 350;

export type InviterCheck =
  | { state: "empty" }
  | { state: "invalid" }
  | { state: "checking"; code: string }
  | { state: "found"; code: string; inviter: ReferralPerson }
  | { state: "unknown"; code: string }
  | { state: "unreachable"; code: string };

/** Looks the typed code up once typing settles. Old answers never replace the one for what is typed now. */
export function useInviterLookup(text: string): InviterCheck {
  const code = parseInviteCode(text);
  const [settled, setSettled] = useState<string | null>(code);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(code), CHECK_DELAY_MS);
    return () => clearTimeout(timer);
  }, [code]);
  const lookup = useQuery({
    queryKey: referralKeys.lookup(settled ?? ""),
    queryFn: () => referralsApi.lookup(settled!),
    enabled: Boolean(settled) && settled === code,
    retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 1,
    staleTime: 5 * 60_000,
  });
  if (!text.trim()) return { state: "empty" };
  if (!code) return { state: "invalid" };
  if (settled !== code || lookup.isPending) return { state: "checking", code };
  // An API from before the inviter was in the reply must not take the sign-up page down.
  if (lookup.data?.inviter) return { state: "found", code, inviter: lookup.data.inviter };
  if (lookup.error instanceof ApiError && lookup.error.status === 404) return { state: "unknown", code };
  return { state: "unreachable", code };
}

/** A refusal from PUT /referrals/inviter, in plain words. */
export function inviterProblem(error: unknown) {
  if (error instanceof ApiError) {
    if (error.status === 400) return "That's your own name. Add the friend who invited you.";
    if (error.status === 404) return "No one on fliq has that name";
    if (error.status === 409 && /offer has ended/i.test(error.message)) return "This invite offer has ended.";
    if (error.status === 409) return "Your account already has an inviter, or it's past its first week.";
  }
  return "We couldn't save that just now. You can add it later from Invite friends.";
}
