"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { currencies, formatPayout } from "./currencies";
import { CurrencyPicker } from "./currency-picker";
import { usePublicRate } from "./use-public-rate";

const amounts = [20, 50, 100];

const bigNumber =
  "mt-3 block text-[52px] leading-none font-medium tracking-[-0.055em] whitespace-nowrap tabular-nums lg:text-[clamp(44px,5vw,72px)]";

function Glyph({ children, className }: { children: string; className: string }) {
  return (
    <span aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-clip select-none">
      <span
        className={`drift absolute leading-none [--drift:70px] font-medium tracking-[-0.06em] ${className}`}
      >
        {children}
      </span>
    </span>
  );
}

export function HeroExchange({ phone }: { phone: ReactNode }) {
  const [amount, setAmount] = useState(50);
  const [currency, setCurrency] = useState(currencies[0]);
  const { rate, isPending } = usePublicRate(currency.code);
  const glyphSize =
    currency.symbol.length > 1
      ? "text-[130px] lg:text-[clamp(130px,13vw,190px)]"
      : "text-[300px] lg:text-[560px]";

  return (
    <div className="recede relative overflow-clip rounded-[32px] lg:grid lg:h-[660px] lg:grid-cols-2 lg:rounded-[44px]">
      <div className="relative bg-[#e4dcff] p-7 pb-9 lg:p-12">
        <Glyph className="-top-10 -right-6 text-[300px] text-[#d2c4ff] lg:top-auto lg:right-auto lg:-bottom-20 lg:-left-10 lg:text-[560px]">
          $
        </Glyph>
        <div className="relative">
          <p className="text-[17px] text-ink/70">You send</p>
          <p className={bigNumber}>${amount}</p>
          <div role="group" aria-label="Amount to send" className="mt-7 flex gap-2">
            {amounts.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={option === amount}
                onClick={() => setAmount(option)}
                className="h-11 cursor-pointer rounded-full bg-white/60 px-5 text-[15px] font-medium tabular-nums transition-colors hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink aria-pressed:bg-ink aria-pressed:text-white"
              >
                ${option}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="relative z-10 bg-accent p-7 pt-9 text-white lg:z-auto lg:p-12 lg:text-right">
        <Glyph
          key={currency.code}
          className={`right-0 -bottom-6 text-[#6c5cec] lg:right-6 lg:-bottom-6 ${glyphSize}`}
        >
          {currency.symbol}
        </Glyph>
        <div className="relative z-10 lg:flex lg:flex-col lg:items-end">
          <p className="text-[17px] text-white/80">{rate ? "They get about" : "They get"}</p>
          <p aria-live="polite" className={bigNumber}>
            {rate
              ? formatPayout(currency, amount * rate)
              : isPending
                ? "…"
                : `${currency.name.split(" ").at(-1)}s`}
          </p>
          <div className="mt-7">
            <CurrencyPicker selected={currency} onSelect={setCurrency} />
          </div>
          <p className="mt-4 text-[15px] leading-[1.4] text-white/80 lg:max-w-[200px]">
            {rate ? (
              <Link
                href={`/rates/${currency.code}`}
                className="underline decoration-white/40 underline-offset-4 hover:decoration-white"
              >
                At the live rate, after fees
              </Link>
            ) : (
              "The app shows the amount before you pay"
            )}
          </p>
        </div>
      </div>
      <div className="relative -mt-px bg-accent px-7 lg:absolute lg:top-14 lg:left-1/2 lg:mt-0 lg:-translate-x-1/2 lg:bg-transparent lg:px-0">
        {phone}
      </div>
    </div>
  );
}
