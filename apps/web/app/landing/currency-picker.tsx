"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { currencies, type PayoutCurrency } from "./currencies";

function Flag({ src }: { src: string }) {
  return <Image src={src} alt="" width={28} height={28} className="size-7 rounded-full object-cover" />;
}

export function CurrencyPicker({
  selected,
  onSelect,
}: {
  selected: PayoutCurrency;
  onSelect: (currency: PayoutCurrency) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  function choose(currency: PayoutCurrency) {
    onSelect(currency);
    setOpen(false);
    trigger.current?.focus();
  }

  return (
    <div ref={root} className="relative w-fit">
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-label={`They receive ${selected.name}. Change currency`}
        onClick={() => setOpen(!open)}
        className="flex h-11 cursor-pointer items-center gap-2.5 rounded-full bg-white pr-4 pl-2 text-[15px] font-medium text-ink transition-colors hover:bg-white/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
      >
        <Flag src={selected.flag} />
        {selected.name}
        <svg
          width="12"
          height="12"
          viewBox="0 0 12 12"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className={`transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
        >
          <path d="m2.5 4.5 3.5 3.5 3.5-3.5" />
        </svg>
      </button>
      {open && (
        <ul className="absolute top-[calc(100%+8px)] left-0 z-30 w-[256px] rounded-[24px] bg-white p-2 text-left text-ink shadow-[0_32px_64px_-20px_rgba(13,8,60,0.6)] lg:right-0 lg:left-auto">
          {currencies.map((currency) => (
            <li key={currency.code}>
              <button
                type="button"
                aria-pressed={currency === selected}
                onClick={() => choose(currency)}
                className="flex w-full cursor-pointer items-center gap-3 rounded-[16px] px-2.5 py-2.5 text-[15px] hover:bg-[#f5f5f8] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent aria-pressed:bg-[#ebe6ff]"
              >
                <Flag src={currency.flag} />
                <span className="font-medium">{currency.name}</span>
                <span className="ml-auto text-[13px] text-ink-soft uppercase">{currency.code}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
