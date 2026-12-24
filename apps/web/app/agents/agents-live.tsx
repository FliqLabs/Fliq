"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import type { ReactNode } from "react";
import { pill } from "../landing/styles";
import { ApiError, type AgentList, fliqApi, type Money } from "../lib/fliq-api";

type Agent = AgentList["agents"][number];

const stateStyles: Record<string, string> = {
  active: "bg-[#d9f3e2] text-[#0f6b35]",
  pending: "bg-[#fdecc4] text-[#7a5200]",
};

function money(value: Money) {
  return new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: value.currency,
    maximumFractionDigits: 2,
  }).format(Number(value.amount));
}

function spentPercent({ spent_today: spent, daily_cap: cap }: Agent) {
  if (spent.currency !== cap.currency || Number(cap.amount) <= 0) return 0;
  return Math.min(100, Math.max(0, (Number(spent.amount) / Number(cap.amount)) * 100));
}

function AgentCard({ agent }: { agent: Agent }) {
  const facts = [
    { label: "Per payment", value: money(agent.per_payout_cap) },
    { label: "Currencies", value: agent.currencies.join(" · ") },
    { label: "Can pay", value: agent.saved_accounts_only ? "Saved accounts only" : "Any verified account" },
    { label: "Expires", value: new Date(agent.expires_at).toLocaleDateString("en-NG") },
  ];

  return (
    <li className="rounded-[22px] bg-white p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[17px] font-medium tracking-[-0.02em]">{agent.name}</p>
          <p className="mt-0.5 text-[13px] break-all text-ink-soft">{agent.agent_id}</p>
        </div>
        <span
          className={`shrink-0 rounded-full px-2.5 py-1 text-[13px] capitalize ${stateStyles[agent.state] ?? "bg-[#f5f5f8] text-ink-soft"}`}
        >
          {agent.state}
        </span>
      </div>
      <p className="mt-6 text-[32px] leading-none font-medium tracking-[-0.05em] tabular-nums">
        {money(agent.spent_today)}
      </p>
      <p className="mt-1.5 text-[13px] text-ink-soft">spent today, of {money(agent.daily_cap)}</p>
      <div className="mt-4 h-2 overflow-hidden rounded-full bg-[#ebe6ff]">
        <div className="h-full rounded-full bg-accent" style={{ width: `${spentPercent(agent)}%` }} />
      </div>
      <dl className="mt-5 text-[15px]">
        {facts.map(({ label, value }) => (
          <div key={label} className="flex justify-between gap-4 border-t border-black/[0.08] py-2.5">
            <dt className="text-ink-soft">{label}</dt>
            <dd className="text-right">{value}</dd>
          </div>
        ))}
      </dl>
    </li>
  );
}

function Notice({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center py-14 text-center">
      <p className="max-w-[300px] text-[17px] font-medium tracking-[-0.02em]">{title}</p>
      {children}
    </div>
  );
}

export function AgentsLive() {
  const { data, isPending, error, refetch } = useQuery({
    queryKey: ["agents"],
    queryFn: () => fliqApi<AgentList>("agents"),
  });
  const signedOut = error instanceof ApiError && error.status === 401;

  return (
    <div className="flex min-h-[380px] flex-col rounded-[28px] bg-[#f5f5f8] p-5 sm:p-6">
      <div className="flex justify-between text-[15px]">
        <p className="font-medium">Your agents</p>
        {data && <p className="text-ink-soft">{data.agents.length} connected</p>}
      </div>
      {isPending && <Notice title="Loading your agents…" />}
      {signedOut && (
        <Notice title="Sign in to see your agents">
          <Link href="/sign-in" className={`${pill.secondary} mt-5 h-10 px-5 text-sm`}>
            Log in
          </Link>
        </Notice>
      )}
      {error && !signedOut && (
        <Notice title={error.message}>
          <button
            type="button"
            onClick={() => refetch()}
            className={`${pill.secondary} mt-5 h-10 px-5 text-sm`}
          >
            Try again
          </button>
        </Notice>
      )}
      {data?.agents.length === 0 && (
        <Notice title="No agents connected yet">
          <p className="mt-2 max-w-[300px] text-[15px] text-ink-soft">
            They show up here with their limits and what they have spent.
          </p>
        </Notice>
      )}
      {data && data.agents.length > 0 && (
        <ul className="mt-5 space-y-3">
          {data.agents.map((agent) => (
            <AgentCard key={agent.agent_id} agent={agent} />
          ))}
        </ul>
      )}
    </div>
  );
}
