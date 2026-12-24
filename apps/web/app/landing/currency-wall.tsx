"use client";

import Image from "next/image";
import Link from "next/link";
import { useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { currencies, currencyPalettes, formatPayout, type PayoutCurrency } from "./currencies";
import { ScrollTitle } from "./scroll-title";
import { landingContainer } from "./styles";
import { usePinnedStep } from "./use-pinned-step";
import { usePublicRate } from "./use-public-rate";

function LiveRate({ currency }: { currency: PayoutCurrency }) {
  const { rate, isPending } = usePublicRate(currency.code);
  if (isPending) return <span>Checking the rate…</span>;
  if (!rate) return <span>You see the rate in the app before you pay</span>;
  return (
    <Link
      href={`/rates/${currency.code}`}
      className="pointer-events-auto underline decoration-current/40 underline-offset-4 hover:decoration-current"
    >
      $1 lands as {formatPayout(currency, rate, 2)} right now
    </Link>
  );
}

function Panel({
  currency,
  index,
  open,
  onOpen,
}: {
  currency: PayoutCurrency;
  index: number;
  open: boolean;
  onOpen: () => void;
}) {
  // Panels slide under a still pointer while the page scrolls; only a real move should open one.
  const openOnMove = ({ pointerType, movementX, movementY }: PointerEvent) => {
    if (!open && pointerType === "mouse" && (movementX || movementY)) onOpen();
  };

  return (
    <li
      style={{ "--i": index } as CSSProperties}
      className={`rise-card relative overflow-clip rounded-[28px] transition-[flex-grow,height] duration-900 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none lg:h-[clamp(400px,calc(100svh-320px),540px)] lg:min-w-0 lg:basis-0 lg:rounded-[36px] ${currencyPalettes[currency.code]} ${open ? "h-[340px] lg:grow-[5]" : "h-[84px] lg:grow"}`}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-label={`${currency.name}, ${currency.country}`}
        onClick={onOpen}
        onPointerMove={openOnMove}
        className="absolute inset-0 z-10 cursor-pointer rounded-[inherit] focus-visible:outline-2 focus-visible:-outline-offset-6 focus-visible:outline-current"
      />
      <span
        aria-hidden="true"
        className={`absolute leading-none font-medium tracking-[-0.07em] whitespace-nowrap transition-opacity duration-300 select-none ${currency.symbol.length > 1 ? "text-[120px] lg:text-[clamp(200px,28svh,270px)]" : "text-[130px] lg:text-[clamp(220px,34svh,330px)]"} bottom-[124px] left-5 lg:bottom-[120px] lg:left-7 ${open ? "opacity-100 delay-150" : "opacity-0"}`}
      >
        {currency.symbol}
      </span>
      <div className="pointer-events-none absolute top-5 left-5 z-20 flex items-center gap-3.5 lg:top-7 lg:left-7">
        <Image
          src={currency.flag}
          alt=""
          width={44}
          height={44}
          className="size-11 shrink-0 rounded-full object-cover ring-1 ring-black/10"
        />
        <span
          className={`text-[19px] font-medium tracking-[-0.03em] whitespace-nowrap transition-opacity duration-300 ${open ? "lg:opacity-100 lg:delay-150" : "lg:opacity-0"}`}
        >
          {currency.country}
        </span>
      </div>
      <span
        aria-hidden="true"
        className={`absolute top-7 right-6 text-[17px] font-medium tracking-[-0.02em] uppercase transition-opacity duration-300 lg:top-auto lg:right-auto lg:bottom-7 lg:left-7 lg:text-[26px] ${open ? "opacity-0" : "opacity-100"}`}
      >
        {currency.code}
      </span>
      {open && (
        <div className="pointer-events-none absolute bottom-6 left-5 z-20 w-max max-w-[calc(100vw-80px)] animate-rise motion-reduce:animate-none lg:bottom-7 lg:left-7">
          <p className="text-[21px] font-medium tracking-[-0.03em]">{currency.name}</p>
          <p className="mt-0.5 text-[15px] opacity-80">{currency.methods}</p>
          <p className="mt-1.5 text-[15px] opacity-80">
            <LiveRate currency={currency} />
          </p>
        </div>
      )}
    </li>
  );
}

export function CurrencyWall() {
  const [openIndex, setOpenIndex] = useState(0);
  const track = useRef<HTMLDivElement>(null);
  usePinnedStep(track, currencies.length, setOpenIndex);

  return (
    <section id="currencies" className={`${landingContainer} scroll-mt-4`}>
      <div ref={track} className="pinned:h-[320svh]">
        <div className="pt-24 pinned:sticky pinned:top-0 pinned:flex pinned:h-svh pinned:flex-col pinned:justify-center pinned:pt-20">
          <div className="lg:flex lg:items-end lg:justify-between lg:gap-12">
            <ScrollTitle>One dollar balance. Five currencies out.</ScrollTitle>
            <p className="mt-5 max-w-[400px] text-[17px] leading-[1.55] tracking-[-0.01em] text-ink-soft lg:mt-0">
              Send from your dollars and they get their own money, in a bank account or a mobile wallet. More
              currencies are on the way.
            </p>
          </div>
          <ul className="mt-12 flex flex-col gap-2.5 lg:flex-row lg:gap-3">
            {currencies.map((currency, index) => (
              <Panel
                key={currency.code}
                currency={currency}
                index={index}
                open={index === openIndex}
                onOpen={() => setOpenIndex(index)}
              />
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
