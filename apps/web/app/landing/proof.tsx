import Image from "next/image";
import { DeviceFrame } from "./device-frame";
import { ScrollTitle } from "./scroll-title";
import { landingContainer } from "./styles";

const card = "overflow-clip rounded-[28px] border border-black/[0.07]";

export function Proof() {
  return (
    <section id="trust" className={`${landingContainer} scroll-mt-4 py-24 lg:py-36`}>
      <div className="reveal max-w-[640px]">
        <ScrollTitle>Every payment ends with proof</ScrollTitle>
        <p className="mt-5 max-w-[500px] text-[17px] leading-[1.55] tracking-[-0.01em] text-ink-soft">
          You see what will land before you pay, and a receipt once it has.
        </p>
      </div>
      <div className="mt-12 grid gap-4 lg:mt-16 lg:grid-cols-3">
        <article
          className={`${card} rise-card flex flex-col items-center bg-[radial-gradient(120%_60%_at_50%_100%,#c9baff_0%,#f1edff_60%,#fff_100%)] px-7 pt-7`}
        >
          <div className="w-full">
            <h3 className="text-[21px] leading-[1.2] font-medium tracking-[-0.03em]">
              A receipt you can check
            </h3>
            <p className="mt-2 text-[15px] leading-[1.5] text-ink-soft">
              What arrived and how long it took. For Nigerian banks, it carries the NIP session number too.
            </p>
          </div>
          <DeviceFrame className="drift mt-9 -mb-24 w-[272px] [--drift:28px] shrink-0">
            <Image
              src="/landing/app/receipt.webp"
              alt="A paid receipt: 68,816 naira landed in 21 seconds, with the bank's NIP session number"
              width={720}
              height={1566}
              sizes="272px"
              className="block h-auto w-full"
            />
          </DeviceFrame>
        </article>
        <article
          className={`${card} rise-card flex min-h-[260px] flex-col bg-[#f5f5f8] p-7 sm:p-9 lg:col-span-2`}
        >
          <p className="text-[15px] text-ink-soft">Measured on mainnet, 14 November 2026</p>
          <p className="mt-auto pt-10 text-[clamp(44px,7vw,92px)] leading-none font-medium tracking-[-0.05em]">
            ~40 seconds
          </p>
          <p className="mt-5 max-w-[440px] text-[15px] leading-[1.5] text-ink-soft">
            From Face ID to a Nigerian bank account, for a real $1 cash-out. One run, not a promise: on a slow
            day it has taken several minutes.
          </p>
        </article>
      </div>
    </section>
  );
}
