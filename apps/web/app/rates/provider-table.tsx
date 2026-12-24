"use client";

import { useQuery } from "@tanstack/react-query";
import { type Corridor, withTimeout } from "../lib/corridors";
import { fliqApi } from "../lib/fliq-api";
import { formatTime, isRetryable, providerName, type RateBoard } from "./rate-data";

const EMPTY = "–";

const statusStyles = {
  live: "bg-[#e3f6e9] text-[#0f6b35]",
  stale: "bg-[#fdf1d6] text-[#7a5200]",
  paused: "bg-[#f5f5f8] text-ink-soft",
};

function Quotes({
  board,
  corridor,
  format,
}: {
  board: RateBoard;
  corridor: Corridor;
  format: (value: number) => string;
}) {
  return (
    <div
      tabIndex={0}
      role="region"
      aria-label="Provider quotes"
      className="mt-6 overflow-x-auto focus-visible:outline-2 focus-visible:outline-accent"
    >
      <table className="w-full min-w-[720px] text-left text-[15px]">
        <thead>
          <tr className="border-b border-black/[0.08] text-[13px] text-ink-soft [&>th]:py-3 [&>th]:pr-4 [&>th]:font-normal">
            <th>Provider</th>
            <th>Rate for $1</th>
            <th>Fee</th>
            <th>${Number(board.amount)} lands as</th>
            <th>Status</th>
            <th>Updated</th>
          </tr>
        </thead>
        <tbody>
          {board.providers.map((provider) => (
            <tr
              key={provider.provider}
              className="border-b border-black/[0.08] tabular-nums last:border-0 [&>td]:py-5 [&>td]:pr-4"
            >
              <td className="text-[17px] font-medium tracking-[-0.02em]">
                {providerName(provider.provider)}
                {provider.provider === board.best && (
                  <span className="ml-2.5 rounded-full bg-[#ebe6ff] px-2.5 py-1 text-xs tracking-normal text-[#3b2fa3]">
                    Best
                  </span>
                )}
              </td>
              <td>{provider.rate === null ? EMPTY : format(provider.rate)}</td>
              <td>
                {provider.fee === null ? EMPTY : format(provider.fee)}
                {provider.fee_percent !== null && ` (${provider.fee_percent}%)`}
              </td>
              <td className="font-medium">{provider.receive === null ? EMPTY : format(provider.receive)}</td>
              <td>
                <span
                  className={`rounded-full px-2.5 py-1 text-[13px] capitalize ${statusStyles[provider.status]}`}
                >
                  {provider.status}
                </span>
                {provider.not_offered_reason && (
                  <p className="mt-2 max-w-44 text-[13px] text-ink-soft">{provider.not_offered_reason}</p>
                )}
              </td>
              <td className="text-ink-soft">{formatTime(provider.updated_at, corridor)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ProviderTable({
  corridor,
  format,
}: {
  corridor: Corridor;
  format: (value: number) => string;
}) {
  const { data: board, isPending } = useQuery({
    queryKey: ["rate-board", "usdc", corridor.code],
    queryFn: () => fliqApi<RateBoard>(`rates/usdc/${corridor.code}/providers`, withTimeout()),
    staleTime: 10_000,
    refetchInterval: 15_000,
    retry: (failureCount, failure) => isRetryable(failure) && failureCount < 1,
  });
  const message = isPending
    ? "Loading provider quotes…"
    : !board
      ? "Provider quotes unavailable right now."
      : "No provider is quoting this currency yet.";

  return (
    <section>
      <h2 className="text-[24px] font-medium tracking-[-0.035em]">Who&apos;s quoting</h2>
      <p className="mt-1 text-[15px] text-ink-soft">fliq picks the provider where the most lands.</p>
      {board?.providers.length ? (
        <Quotes board={board} corridor={corridor} format={format} />
      ) : (
        <p className="mt-6 border-y border-black/[0.08] py-8 text-[15px] text-ink-soft">{message}</p>
      )}
    </section>
  );
}
