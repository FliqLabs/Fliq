"use client";

import { useState } from "react";
import { currencyPalettes } from "../landing/currencies";
import { type Corridor } from "../lib/corridors";
import { payoutCurrency } from "./rate-data";

export function Converter({
  corridor,
  rate,
  note,
  format,
}: {
  corridor: Corridor;
  rate?: number;
  note: string;
  format: (value: number) => string;
}) {
  const [amount, setAmount] = useState("100");
  const dollars = Number(amount);
  const validAmount = Number.isFinite(dollars) && dollars > 0;
  const currency = payoutCurrency(corridor.code);

  return (
    <section
      aria-label="Rate and estimate"
      className="grid overflow-clip rounded-[32px] sm:rounded-[44px] lg:grid-cols-[1fr_1.5fr]"
    >
      <label className="flex min-h-[200px] cursor-text flex-col justify-between bg-[#f5f5f8] p-6 focus-within:outline-2 focus-within:-outline-offset-4 focus-within:outline-accent sm:p-9 lg:min-h-[400px]">
        <span className="text-[17px] tracking-[-0.01em] text-ink-soft">You send</span>
        <span className="flex items-baseline text-[clamp(52px,7vw,92px)] leading-none font-medium tracking-[-0.06em]">
          $
          <input
            type="number"
            inputMode="decimal"
            min="0.01"
            step="0.01"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            className="w-full min-w-0 [appearance:textfield] bg-transparent outline-none [&::-webkit-inner-spin-button]:appearance-none"
          />
        </span>
      </label>
      <div
        className={`relative isolate flex min-h-[240px] flex-col justify-between overflow-clip p-6 sm:p-9 ${currencyPalettes[corridor.code] ?? "bg-ink text-white"}`}
      >
        <span
          aria-hidden="true"
          className="absolute -top-[0.14em] -right-[0.05em] -z-10 text-[clamp(200px,30vw,420px)] leading-none font-medium tracking-[-0.07em] opacity-[0.12] select-none"
        >
          {currency?.symbol ?? corridor.currency}
        </span>
        <span className="text-[17px] tracking-[-0.01em]">
          {currency ? `They get · ${currency.methods}` : "Worth about"}
        </span>
        <div aria-live="polite">
          {rate !== undefined && (
            <p className="text-[clamp(38px,6.4vw,84px)] leading-none font-medium tracking-[-0.06em] break-words tabular-nums">
              {validAmount ? format(dollars * rate) : "Enter an amount"}
            </p>
          )}
          <p
            className={
              rate === undefined ? "max-w-[460px] text-[24px] tracking-[-0.03em]" : "mt-4 text-[15px]"
            }
          >
            {note}
          </p>
        </div>
      </div>
    </section>
  );
}
