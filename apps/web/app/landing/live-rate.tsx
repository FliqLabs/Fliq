"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { fliqApi } from "../lib/fliq-api";
import { corridorFor, moneyFormatter, withTimeout } from "../lib/corridors";

type PublicRate = { rate: number; provider: string; providers_quoting: number; fetched_at: string };

export function LiveRate({ className = "" }: { className?: string }) {
  const corridor = corridorFor("ngn");
  const query = useQuery({
    queryKey: ["public-rate", "usdc", "ngn"],
    queryFn: () => fliqApi<PublicRate>("rates/usdc/ngn", withTimeout()),
    staleTime: 10_000,
    refetchInterval: 60_000,
    retry: false,
  });
  const rate = query.data;
  const value = rate && corridor ? moneyFormatter(corridor).format(rate.rate) : null;

  return (
    <Link href="/rates" className={`group ${className}`}>
      <p className="flex items-center justify-center gap-2 text-xs font-semibold tracking-[0.16em] text-zinc-500 uppercase">
        <span className="relative flex size-2">
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-60 motion-reduce:animate-none" />
          <span className="relative inline-flex size-2 rounded-full bg-emerald-400" />
        </span>
        Live now
      </p>
      <p className="mt-6 text-sm text-zinc-400">1 USDC lands in a Nigerian bank account as</p>
      {value ? (
        <p className="mt-2 text-5xl font-semibold tracking-tight tabular-nums lg:text-6xl">{value}</p>
      ) : (
        <p className="mt-4 text-lg font-medium text-zinc-300">
          {query.isPending ? "Checking providers" : "Open the live rates"}
        </p>
      )}
      <p className="mx-auto mt-5 max-w-xs text-sm leading-6 text-zinc-400">
        {rate
          ? rate.providers_quoting === 1
            ? "After every fee, from the provider quoting right now."
            : `After every fee. Best of ${rate.providers_quoting} providers quoting right now.`
          : "After every fee, from the providers quoting right now."}
      </p>
      <span className="mt-6 inline-block text-sm text-white group-hover:text-brand">See all rates</span>
    </Link>
  );
}
