"use client";

import { useQuery } from "@tanstack/react-query";
import { dollarApi } from "../../lib/dollar-api";

export const dollarKeys = {
  balance: ["dollar", "balance"] as const,
  activity: ["dollar", "activity"] as const,
  banks: ["dollar", "banks"] as const,
};

export const useDollarBalance = () =>
  useQuery({ queryKey: dollarKeys.balance, queryFn: dollarApi.balance, refetchInterval: 8_000 });
export const useDollarActivity = () =>
  useQuery({ queryKey: dollarKeys.activity, queryFn: dollarApi.activity, refetchInterval: 8_000 });
export const useSavedBanks = () => useQuery({ queryKey: dollarKeys.banks, queryFn: dollarApi.savedBanks });
