"use client";

import { useQuery } from "@tanstack/react-query";
import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { type Corridor, withTimeout } from "../lib/corridors";
import { ApiError, fliqApi } from "../lib/fliq-api";
import { type HistoryRange, isRetryable, type RateHistory } from "./rate-data";

type Point = { time: string; rate: number };
type Format = (value: number) => string;

const ranges = ["24h", "7d", "30d"] as const;

function toPoints(history?: RateHistory): Point[] {
  return (history?.points ?? []).flatMap((point) => {
    const time = point.timestamp ?? point.time ?? point.at;
    const rate = point.rate ?? point.best_rate ?? point.best;
    if (typeof time !== "string" || typeof rate !== "number") return [];
    if (!Number.isFinite(rate) || Number.isNaN(Date.parse(time))) return [];
    return [{ time, rate }];
  });
}

function timeLabel(value: string, corridor: Corridor, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat("en-GB", { timeZone: corridor.timeZone, ...options }).format(
    new Date(value),
  );
}

function axisOptions(range: HistoryRange): Intl.DateTimeFormatOptions {
  return range === "24h" ? { hour: "2-digit", minute: "2-digit" } : { month: "short", day: "numeric" };
}

function Plot({
  points,
  range,
  corridor,
  format,
}: {
  points: Point[];
  range: HistoryRange;
  corridor: Corridor;
  format: Format;
}) {
  const [active, setActive] = useState<number | null>(null);
  const rates = points.map((point) => point.rate);
  const low = Math.min(...rates);
  const high = Math.max(...rates);
  const padding = (high - low || high * 0.01) * 0.12;
  const min = low - padding;
  const max = high + padding;
  const last = points.length - 1;
  const x = (index: number) => (last === 0 ? 50 : (index / last) * 100);
  const y = (rate: number) => ((max - rate) / (max - min)) * 100;
  const line = points.map(({ rate }, index) => `${x(index)},${y(rate)}`).join(" ");
  const shown = active === null ? undefined : points[Math.min(active, last)];

  const followPointer = ({ clientX, currentTarget }: PointerEvent<HTMLDivElement>) => {
    const { left, width } = currentTarget.getBoundingClientRect();
    setActive(Math.round(Math.min(1, Math.max(0, (clientX - left) / width)) * last));
  };
  const stepWithKeys = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    setActive((current) => Math.min(last, Math.max(0, (current ?? last) + step)));
  };

  return (
    <>
      <div className="flex gap-3">
        <div
          tabIndex={0}
          role="group"
          aria-label={`USDC to ${corridor.currency} over ${range}. Low ${format(low)}, high ${format(high)}. Use the left and right arrow keys to read each point.`}
          onPointerMove={followPointer}
          onPointerDown={followPointer}
          onPointerLeave={() => setActive(null)}
          onBlur={() => setActive(null)}
          onKeyDown={stepWithKeys}
          className="relative h-[260px] min-w-0 flex-1 touch-pan-y rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent sm:h-[340px]"
        >
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden="true"
            className="absolute inset-0 size-full overflow-visible"
          >
            {[high, (high + low) / 2, low].map((rate, index) => (
              <line
                key={index}
                x2="100"
                y1={y(rate)}
                y2={y(rate)}
                stroke="#e6e6ec"
                vectorEffect="non-scaling-stroke"
              />
            ))}
            <polyline
              points={line}
              fill="none"
              stroke="#5b4be0"
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          {shown && active !== null && (
            <>
              <span
                aria-hidden="true"
                className="absolute inset-y-0 w-px bg-ink/25"
                style={{ left: `${x(active)}%` }}
              />
              <span
                aria-hidden="true"
                className="absolute size-3 -translate-1/2 rounded-full bg-accent ring-2 ring-white"
                style={{ left: `${x(active)}%`, top: `${y(shown.rate)}%` }}
              />
              <div
                role="status"
                className="pointer-events-none absolute top-0 rounded-2xl bg-ink px-3.5 py-2.5 whitespace-nowrap text-white"
                style={{ left: `${x(active)}%`, translate: `-${x(active)}% -30%` }}
              >
                <p className="text-[15px] font-medium tabular-nums">{format(shown.rate)}</p>
                <p className="text-xs text-white/70">
                  {timeLabel(shown.time, corridor, {
                    day: "numeric",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </p>
              </div>
            </>
          )}
        </div>
        <div aria-hidden="true" className="relative w-[72px] shrink-0 text-xs text-ink-soft tabular-nums">
          {(high === low ? [high] : [high, low]).map((rate) => (
            <span key={rate} className="absolute -translate-y-1/2" style={{ top: `${y(rate)}%` }}>
              {format(rate)}
            </span>
          ))}
        </div>
      </div>
      <div aria-hidden="true" className="mt-3 flex justify-between pr-[84px] text-xs text-ink-soft">
        {[...new Set([0, Math.floor(last / 2), last])].map((index) => (
          <span key={index}>{timeLabel(points[index].time, corridor, axisOptions(range))}</span>
        ))}
      </div>
    </>
  );
}

function Message({ children, role }: { children: string; role?: "alert" | "status" }) {
  return (
    <p
      role={role}
      className="grid h-[260px] place-items-center text-center text-[15px] text-ink-soft sm:h-[340px]"
    >
      {children}
    </p>
  );
}

export function RateChart({ corridor, format }: { corridor: Corridor; format: Format }) {
  const [range, setRange] = useState<HistoryRange>("24h");
  const { data, isPending, error } = useQuery({
    queryKey: ["rate-history", "usdc", corridor.code, range],
    queryFn: () => fliqApi<RateHistory>(`rates/usdc/${corridor.code}/history?range=${range}`, withTimeout()),
    retry: (failureCount, failure) => isRetryable(failure) && failureCount < 1,
    staleTime: 60_000,
    refetchInterval: 60_000,
  });
  const points = toPoints(data);

  return (
    <section className="rounded-[28px] border border-black/[0.08] p-5 sm:p-9">
      <div className="mb-10 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-[24px] font-medium tracking-[-0.035em]">Rate history</h2>
          <p className="mt-1 text-[15px] text-ink-soft">
            {corridor.currency} for $1, best rate after fees, {corridor.cityTime}
          </p>
        </div>
        <div role="group" aria-label="Rate history range" className="flex rounded-full bg-[#f5f5f8] p-1">
          {ranges.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={range === option}
              onClick={() => setRange(option)}
              className="rounded-full px-4 py-2 text-sm font-medium text-ink-soft hover:text-ink focus-visible:outline-2 focus-visible:outline-accent aria-pressed:bg-ink aria-pressed:text-white"
            >
              {option}
            </button>
          ))}
        </div>
      </div>
      {isPending ? (
        <Message role="status">Loading rate history…</Message>
      ) : points.length > 0 ? (
        <Plot key={range} points={points} range={range} corridor={corridor} format={format} />
      ) : error ? (
        <Message role="alert">
          {error instanceof ApiError ? error.message : "Rate history unavailable right now."}
        </Message>
      ) : (
        <Message>No rate history yet</Message>
      )}
    </section>
  );
}
