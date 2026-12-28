"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { dollarApi } from "../../lib/dollar-api";

export const dollarKeys = {
  wallet: ["dollar", "wallet"] as const,
  balance: ["dollar", "balance"] as const,
  activity: ["dollar", "activity"] as const,
  allActivity: ["dollar", "activity", "all"] as const,
  banks: ["dollar", "banks"] as const,
  recent: ["dollar", "recent"] as const,
  oldBalance: ["dollar", "old-balance"] as const,
  requests: ["dollar", "requests"] as const,
};

export const useDollarWallet = () =>
  useQuery({ queryKey: dollarKeys.wallet, queryFn: dollarApi.wallet, staleTime: 5 * 60_000 });
export const useDollarBalance = () =>
  useQuery({ queryKey: dollarKeys.balance, queryFn: dollarApi.balance, refetchInterval: 8_000 });
export const useDollarActivity = () =>
  useQuery({
    queryKey: dollarKeys.activity,
    queryFn: () => dollarApi.activity(),
    select: (page) => page.items,
    refetchInterval: 8_000,
  });
export const useAllDollarActivity = () =>
  useInfiniteQuery({
    queryKey: dollarKeys.allActivity,
    queryFn: ({ pageParam }) => dollarApi.activity(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next_cursor,
  });
export const useRecentPeople = () =>
  useQuery({ queryKey: dollarKeys.recent, queryFn: dollarApi.recentPeople, staleTime: 60_000 });
export const useSavedBanks = () => useQuery({ queryKey: dollarKeys.banks, queryFn: dollarApi.savedBanks });
