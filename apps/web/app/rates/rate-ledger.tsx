"use client";

import Link from "next/link";
import { useState, type CSSProperties } from "react";
import { currencyPalettes, formatPayout, type PayoutCurrency } from "../landing/currencies";
import { moneyFormatter } from "../lib/corridors";
import { isRateNotPublished, payoutCurrency, providerName, useCorridorRates } from "./rate-data";

type CorridorRate = ReturnType<typeof useCorridorRates>[number];

function AmountInput({ amount, onChange }: { amount: string; onChange: (amount: string) => void }) {
  return (
    <label className="flex w-full items-center gap-4 rounded-full bg-[#f5f5f8] py-2 pr-2 pl-6 text-[15px] text-ink-soft focus-within:outline-2 focus-within:outline-accent sm:w-fit">
      You send
      <span className="flex h-12 flex-1 items-center rounded-full bg-white px-5 text-[22px] font-medium tracking-[-0.03em] text-ink sm:flex-none">
        $
        <input
          type="number"
          inputMode="decimal"
          min="1"
          value={amount}
          onChange={(event) => onChange(event.target.value)}
          className="w-full min-w-0 [appearance:textfield] bg-transparent outline-none sm:w-28 [&::-webkit-inner-spin-button]:appearance-none"
        />
      </span>
    </label>
  );
}

function RowAmount({
  row,
  currency,
  dollars,
}: {
  row: CorridorRate;
  currency: PayoutCurrency;
  dollars: number;
}) {
  if (row.rate) {
    return (
      <>
        <span className="block text-[26px] leading-tight font-medium tracking-[-0.045em] tabular-nums sm:text-[clamp(32px,4vw,52px)]">
          {formatPayout(currency, dollars * row.rate.rate, 2)}
        </span>
        <span className="mt-1 block text-[13px] text-ink-soft">
          $1 is {formatPayout(currency, row.rate.rate, 2)} · {providerName(row.rate.provider)}
        </span>
      </>
    );
  }
  const message = row.isPending
    ? "Checking the rate…"
    : isRateNotPublished(row.error)
      ? "Rate shown in the app before you pay"
      : "Rate unavailable right now";
  return <span className="block text-[15px] text-ink-soft">{message}</span>;
}

function LedgerRow({
  row,
  currency,
  dollars,
  index,
}: {
  row: CorridorRate;
  currency: PayoutCurrency;
  dollars: number;
  index: number;
}) {
  return (
    <li style={{ "--i": index } as CSSProperties} className="reveal border-b border-black/[0.08]">
      <Link
        href={`/rates/${currency.code}`}
        className="group flex flex-wrap items-center gap-x-5 gap-y-3 py-5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:flex-nowrap sm:gap-x-7"
      >
        <span
          aria-hidden="true"
          className={`flex h-16 w-20 shrink-0 items-center justify-center rounded-[20px] text-[26px] font-medium tracking-[-0.06em] transition-[width] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none sm:h-24 sm:w-28 sm:rounded-[28px] sm:text-[36px] sm:group-hover:w-44 ${currencyPalettes[currency.code]}`}
        >
          {currency.symbol}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[20px] font-medium tracking-[-0.03em] sm:text-[24px]">
            {currency.name}
          </span>
          <span className="mt-0.5 block text-[15px] text-ink-soft">
            {currency.country} · {currency.methods}
          </span>
        </span>
        <span className="w-full sm:w-auto sm:text-right">
          <RowAmount row={row} currency={currency} dollars={dollars} />
        </span>
      </Link>
    </li>
  );
}

function OtherRates({ rows }: { rows: CorridorRate[] }) {
  return (
    <section className="mt-20 grid gap-8 rounded-[28px] bg-[#f5f5f8] p-6 sm:p-9 lg:grid-cols-[1fr_1.6fr]">
      <div>
        <h2 className="text-[24px] font-medium tracking-[-0.035em]">Not paid out yet</h2>
        <p className="mt-2 max-w-[320px] text-[15px] leading-[1.55] text-ink-soft">
          fliq can&apos;t send these currencies today. Where a provider already quotes one, you can still see
          the rate.
        </p>
      </div>
      <ul className="divide-y divide-black/[0.08]">
        {rows.map(({ corridor, rate }) => (
          <li key={corridor.code} className="flex items-center justify-between gap-4 py-4 text-[15px]">
            <span className="font-medium">{corridor.currencyName}</span>
            {rate ? (
              <Link
                href={`/rates/${corridor.code}`}
                className="tabular-nums underline decoration-black/25 underline-offset-4 hover:decoration-ink"
              >
                $1 is {moneyFormatter(corridor).format(rate.rate)}
              </Link>
            ) : (
              <span className="text-ink-soft">Soon</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function RateLedger() {
  const [amount, setAmount] = useState("100");
  const rates = useCorridorRates();
  const dollars = Math.max(0, Number(amount) || 0);

  return (
    <>
      <AmountInput amount={amount} onChange={setAmount} />
      <ul className="mt-8 border-t border-black/[0.08]">
        {rates.map((row, index) => {
          const currency = payoutCurrency(row.corridor.code);
          return (
            currency && (
              <LedgerRow key={currency.code} row={row} currency={currency} dollars={dollars} index={index} />
            )
          );
        })}
      </ul>
      <OtherRates rows={rates.filter(({ corridor }) => !payoutCurrency(corridor.code))} />
    </>
  );
}
