import Image from "next/image";
import type { CSSProperties, ReactNode } from "react";
import { ScrollTitle } from "./scroll-title";
import { landingContainer } from "./styles";

const points: { title: string; body: string; icon: ReactNode }[] = [
  {
    title: "Signed in with a passkey",
    body: "No password to steal and no seed phrase to lose.",
    icon: (
      <>
        <circle cx="8" cy="15" r="4.5" />
        <path d="m11.5 11.5 8-8M16 7l3 3" />
      </>
    ),
  },
  {
    title: "Your money stays yours",
    body: "Your dollars sit in your own wallet, not in a company account.",
    icon: (
      <>
        <path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3" />
        <rect x="4" y="8" width="16.5" height="11.5" rx="2.5" />
        <path d="M16 13.75h.01" />
      </>
    ),
  },
  {
    title: "Limits only you can change",
    body: "An assistant can never raise its own limit. Changing one needs your passkey.",
    icon: (
      <>
        <path d="M12 3.5 19 6v5.5c0 4.4-2.9 7.4-7 9-4.1-1.6-7-4.6-7-9V6Z" />
        <path d="m9 12 2.2 2.2L15.2 10" />
      </>
    ),
  },
  {
    title: "If a payout fails, you get it back",
    body: "Your money is reserved until the bank is paid. If the payout fails, it returns to your balance.",
    icon: (
      <>
        <path d="M4.5 12a7.5 7.5 0 1 0 2.4-5.5" />
        <path d="M4 4v4h4" />
      </>
    ),
  },
];

const row = "flex items-center justify-between gap-4 rounded-2xl bg-white/[0.07] px-4 py-3.5";

function Toggle() {
  return (
    <span className="flex h-6 w-10 shrink-0 items-center justify-end rounded-full bg-[#7158ff] p-[3px]">
      <span className="size-[18px] rounded-full bg-white" />
    </span>
  );
}

function LimitsPanel() {
  return (
    <div
      role="img"
      aria-label="Example limits for Claude: up to 150,000 naira a day and 50,000 naira per payment, to saved accounts only, with a button to remove access"
      className="w-full max-w-[420px] rounded-[26px] bg-[#12101f]/90 p-5 text-white shadow-[0_40px_80px_-30px_rgba(20,10,90,0.7),inset_0_1px_0_rgba(255,255,255,0.14)] backdrop-blur-xl sm:p-6"
    >
      <div className="flex items-center gap-3">
        <Image src="/app/claude.webp" alt="" width={40} height={40} className="size-10 rounded-full" />
        <div>
          <p className="text-[15px] font-medium">Claude&apos;s limits</p>
          <p className="text-[13px] text-white/60">What Claude can do with your money</p>
        </div>
      </div>
      <div className="mt-5 grid gap-2 text-[14px]">
        <div className={row}>
          <span>Per day</span>
          <span className="tabular-nums">₦150,000</span>
        </div>
        <div className={row}>
          <span>Per payment</span>
          <span className="tabular-nums">₦50,000</span>
        </div>
        <div className={row}>
          <span>Saved accounts only</span>
          <Toggle />
        </div>
        <div className={row}>
          <span>Access</span>
          <span className="rounded-full bg-[#ff6b72]/15 px-3 py-1 text-[13px] font-medium text-[#ff9ba0]">
            Remove
          </span>
        </div>
      </div>
    </div>
  );
}

export function Safety() {
  return (
    <section id="safety" className={`${landingContainer} scroll-mt-4 pb-24 lg:pb-36`}>
      <div className="grid items-center gap-12 lg:grid-cols-2 lg:gap-20">
        <div className="rise-card grid min-h-[440px] place-items-center rounded-[28px] bg-[radial-gradient(90%_80%_at_10%_0%,#ebe6ff_0%,transparent_60%),radial-gradient(90%_90%_at_100%_100%,#1e2cff_0%,transparent_65%),linear-gradient(150deg,#d2c4ff,#7158ff)] p-5 sm:p-10 lg:min-h-[540px]">
          <LimitsPanel />
        </div>
        <div>
          <ScrollTitle>Your money, your rules</ScrollTitle>
          <p className="mt-5 max-w-[440px] text-[17px] leading-[1.55] tracking-[-0.01em] text-ink-soft">
            Money only moves when you approve it, or inside limits you set.
          </p>
          <ul className="mt-9 border-t border-black/[0.08]">
            {points.map(({ title, body, icon }, index) => (
              <li
                key={title}
                style={{ "--i": index } as CSSProperties}
                className="reveal flex gap-4 border-b border-black/[0.08] py-5"
              >
                <span className="grid size-11 shrink-0 place-items-center rounded-[14px] bg-[#ebe6ff] text-accent">
                  <svg
                    width="22"
                    height="22"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    {icon}
                  </svg>
                </span>
                <div>
                  <h3 className="text-[17px] font-medium tracking-[-0.02em]">{title}</h3>
                  <p className="mt-1 text-[15px] leading-[1.5] text-ink-soft">{body}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
