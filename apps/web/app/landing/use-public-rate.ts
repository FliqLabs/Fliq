"use client";

import { useQuery } from "@tanstack/react-query";
import { withTimeout } from "../lib/corridors";
import { fliqApi } from "../lib/fliq-api";

type PublicRate = { rate: number };

export function usePublicRate(currency: string) {
  const query = useQuery({
    queryKey: ["public-rate", "usdc", currency],
    queryFn: () => fliqApi<PublicRate>(`rates/usdc/${currency}`, withTimeout()),
    staleTime: 10_000,
    refetchInterval: ({ state }) => (state.status === "error" ? false : 60_000),
    retry: false,
  });
  return { rate: query.data?.rate, isPending: query.isPending };
}
