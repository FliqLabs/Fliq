import Image from "next/image";
import Link from "next/link";
import type { CSSProperties } from "react";
import { Device } from "./device";
import { ScrollTitle } from "./scroll-title";
import { SoftGlow } from "./soft-glow";
import { landingContainer, pill } from "./styles";

const recording = {
  src: "/landing/app/cash-out.mp4",
  poster: "/landing/app/cash-out-poster.webp",
  label:
    "Cashing out in the fliq app: choosing naira, checking the bank account, typing $3, then ₦4,325 landing.",
  width: 576,
  height: 1248,
};

const steps = ["Pick who to pay", "See what will land", "Confirm with Face ID"];

const destinations = [
  { name: "GTBank", src: "/app/gtbank.webp" },
  { name: "OPay", src: "/app/opay.webp" },
  { name: "M-Pesa", src: "/app/mpesa.webp" },
  { name: "Zenith Bank", src: "/landing/icons/banks/zenith-bank.svg" },
  { name: "Ecobank", src: "/landing/icons/banks/ecobank.svg" },
  { name: "Moniepoint", src: "/landing/icons/banks/moniepoint.svg" },
];

function Glow() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
      <SoftGlow className="top-0 left-[10%] h-full w-[130%] [--glow:rgb(74_54_232/0.36)] motion-reduce:animate-none lg:left-[50%] lg:w-[50%] lg:animate-drift lg:[--glow:rgb(74_54_232/0.55)]" />
      <SoftGlow className="top-[50%] left-[20%] h-[50%] w-[90%] rotate-[40deg] [--glow:rgb(165_148_255/0.16)] lg:left-[45%] lg:w-[26%] lg:[--glow:rgb(165_148_255/0.28)]" />
      <div className="absolute inset-x-0 top-0 h-40 bg-linear-to-b from-night to-transparent" />
    </div>
  );
}

export function CashOut() {
  return (
    <section id="cash-out" data-surface="dark" className="relative isolate overflow-clip bg-night text-white">
      <Glow />
      <div
        className={`${landingContainer} grid items-center gap-16 pt-24 pb-24 lg:grid-cols-[1.1fr_1fr] lg:gap-8 lg:pt-28 lg:pb-36`}
      >
        <div>
          <ScrollTitle>Cash out to the account you already use</ScrollTitle>
          <p className="mt-5 max-w-[460px] text-[17px] leading-[1.55] tracking-[-0.01em] text-white/70">
            Pay a bank account or a mobile wallet in five countries. fliq asks its payout providers for a
            price and picks the one where the most money lands.
          </p>
          <ol className="mt-9 max-w-[460px] border-t border-white/10">
            {steps.map((step, index) => (
              <li
                key={step}
                style={{ "--i": index } as CSSProperties}
                className="reveal flex items-center gap-4 border-b border-white/10 py-4 text-[17px]"
              >
                <span className="grid size-7 place-items-center rounded-full bg-white/10 text-[13px] text-[#d2c4ff] tabular-nums">
                  {index + 1}
                </span>
                {step}
              </li>
            ))}
          </ol>
          <ul className="mt-8 flex max-w-[500px] flex-wrap gap-2">
            {destinations.map(({ name, src }) => (
              <li
                key={name}
                className="flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.06] py-1.5 pr-3.5 pl-1.5 text-sm"
              >
                <span className="grid size-6 place-items-center overflow-hidden rounded-full bg-white">
                  <Image src={src} alt="" width={24} height={24} className="size-full object-contain" />
                </span>
                {name}
              </li>
            ))}
            <li className="flex items-center px-2 text-sm text-white/65">and more</li>
          </ul>
          <Link href="/dashboard" className={`${pill.light} mt-9 h-12 px-6 text-[15px]`}>
            Cash out
          </Link>
        </div>
        <Device recording={recording} className="drift mx-auto w-[280px] sm:w-[296px]" />
      </div>
    </section>
  );
}
