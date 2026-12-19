import Image from "next/image";
import Link from "next/link";
import localFont from "next/font/local";
import type { ReactNode } from "react";
import { MarketingActionLink } from "../components/marketing-action-link";
import { eyebrow } from "./components";
import { checkedOn, compareRows, compareSources, competitors, type Cell } from "./compare";
import { LiveRate } from "./live-rate";

const display = localFont({
  src: "./fonts/montserrat-display.woff2",
  weight: "400 900",
  display: "swap",
});

type Screen = { src: string; alt: string; height: number };

const screenWidth = 720;
const gutter = "w-full px-4 sm:px-5";
const surface = "rounded-[28px] border border-white/[0.07] bg-[#131313]";
const sectionTitle = "text-[28px] leading-[1.1] font-bold tracking-tight lg:text-[40px]";

const screens = {
  home: {
    src: "/landing/app/home.webp",
    alt: "fliq Home: a $100 balance, the live naira rate, Add money and Send",
    height: 1566,
  },
  send: {
    src: "/landing/app/send.webp",
    alt: "Send: saved bank accounts, wallets and pay by username",
    height: 1566,
  },
  amount: {
    src: "/landing/app/amount.webp",
    alt: "Amount: you send $50, they receive 68,816 naira",
    height: 1566,
  },
  confirm: {
    src: "/landing/app/confirm.webp",
    alt: "Confirm: what the recipient receives, the rate after fees, every fee and the best of 4 routes",
    height: 1051,
  },
  receipt: {
    src: "/landing/app/receipt.webp",
    alt: "Paid: 68,816 naira landed in 21 seconds, with the bank's NIP session reference",
    height: 1566,
  },
  addMoney: {
    src: "/landing/app/add-money.webp",
    alt: "Add money: 5,000 naira gets you about $3.57",
    height: 1566,
  },
  addMoneyPay: {
    src: "/landing/app/add-money-pay.webp",
    alt: "Add money: the exact amount and bank details to pay from your own bank app",
    height: 1302,
  },
  receive: {
    src: "/landing/app/receive.webp",
    alt: "Receive USDC: each network with how long it takes",
    height: 1566,
  },
  welcome: { src: "/landing/app/welcome.webp", alt: "Welcome: Continue with passkey", height: 1566 },
} satisfies Record<string, Screen>;

function Phone({
  screen,
  priority = false,
  sizes = "300px",
  className = "",
}: {
  screen: Screen;
  priority?: boolean;
  sizes?: string;
  className?: string;
}) {
  return (
    <div className={`relative w-full shrink-0 self-start ${className}`}>
      <span
        aria-hidden="true"
        className="absolute top-[18%] -left-[3px] h-[7%] w-[3px] rounded-l-sm bg-[#2a2a2a]"
      />
      <span
        aria-hidden="true"
        className="absolute top-[27%] -left-[3px] h-[7%] w-[3px] rounded-l-sm bg-[#2a2a2a]"
      />
      <span
        aria-hidden="true"
        className="absolute top-[22%] -right-[3px] h-[11%] w-[3px] rounded-r-sm bg-[#2a2a2a]"
      />
      <div className="relative overflow-hidden rounded-[17%/8%] border border-[#3a3a3a] bg-black p-[3.2%] shadow-[0_30px_80px_-30px_rgba(165,148,255,0.35),inset_0_0_0_2px_#111]">
        <div className="relative overflow-hidden rounded-[13%/6%]">
          <Image
            src={screen.src}
            alt={screen.alt}
            width={screenWidth}
            height={screen.height}
            priority={priority}
            sizes={sizes}
            className="block h-auto w-full"
          />
          <span
            aria-hidden="true"
            className="absolute top-[1.6%] left-1/2 h-[3.6%] w-[31%] -translate-x-1/2 rounded-full bg-black"
          />
        </div>
      </div>
    </div>
  );
}

function Icon({ children }: { children: ReactNode }) {
  return (
    <span className="mb-6 flex size-11 items-center justify-center rounded-[14px] border border-white/10 bg-white/[0.04] text-brand">
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {children}
      </svg>
    </span>
  );
}

function Tile({
  title,
  body,
  icon,
  shots = [],
  className = "",
  children,
}: {
  title: string;
  body: string;
  icon?: ReactNode;
  shots?: Screen[];
  className?: string;
  children?: ReactNode;
}) {
  const pair = shots.length > 1;
  return (
    <article
      className={`${surface} relative flex flex-col items-center overflow-hidden px-6 pt-12 text-center sm:px-10 lg:pt-16 ${className}`}
    >
      {icon}
      <h3 className="max-w-md text-[28px] leading-[1.1] font-bold tracking-tight lg:text-[34px]">{title}</h3>
      <p className="mt-3 max-w-sm text-[15px] leading-6 text-zinc-400">{body}</p>
      {children}
      {shots.length > 0 && (
        <div className="mt-10 flex h-[340px] w-full items-start justify-center gap-4 lg:mt-12 lg:h-[420px]">
          {shots.map((screen, index) => (
            <Phone
              key={screen.src}
              screen={screen}
              sizes={pair ? "240px" : "300px"}
              className={
                pair ? `max-w-[46%] sm:max-w-[240px] ${index === 1 ? "mt-10" : ""}` : "max-w-[300px]"
              }
            />
          ))}
        </div>
      )}
    </article>
  );
}

export function ProofHero() {
  return (
    <section className={`${gutter} pt-28 lg:pt-36`}>
      <div className="mx-auto max-w-3xl text-center">
        <h1
          className={`${display.className} text-[clamp(40px,7vw,84px)] leading-[0.95] font-black tracking-[-0.05em] text-[#fafaf7] uppercase`}
        >
          Money fluent
          <br />
          in every currency
        </h1>
        <p className="mx-auto mt-6 max-w-[480px] text-base leading-7 text-zinc-400 md:text-lg">
          Move money across borders without the complexity.
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-2.5">
          <MarketingActionLink href="/dashboard">Get started</MarketingActionLink>
          <MarketingActionLink href="/rates" variant="secondary">
            See live rates
          </MarketingActionLink>
        </div>
      </div>
      <div className="relative mx-auto mt-14 max-w-[1280px] pb-6 md:pb-24 lg:mt-20">
        <div className="hidden overflow-hidden rounded-[20px] border border-white/10 bg-black shadow-[0_40px_120px_-40px_rgba(165,148,255,0.3)] md:ml-[10%] md:block">
          <div className="flex gap-1.5 border-b border-white/[0.06] px-4 py-3" aria-hidden="true">
            <span className="size-2.5 rounded-full bg-white/15" />
            <span className="size-2.5 rounded-full bg-white/15" />
            <span className="size-2.5 rounded-full bg-white/15" />
          </div>
          <Image
            src="/landing/app/web-wallet.webp"
            alt="fliq on the web, shown with sample data: Home with the dollar balance, people and recent payments"
            width={1440}
            height={900}
            priority
            sizes="(min-width: 1280px) 1150px, 90vw"
            className="h-auto w-full"
          />
        </div>
        <div className="flex justify-center md:absolute md:bottom-0 md:left-0 md:w-[25%] md:max-w-[300px]">
          <Phone
            screen={screens.home}
            priority
            className="max-w-[280px] animate-float motion-reduce:animate-none md:max-w-none"
          />
        </div>
      </div>
    </section>
  );
}

function MeasuredStat() {
  return (
    <article
      className={`${surface} flex flex-col items-center justify-center px-6 py-14 text-center sm:px-10`}
    >
      <p className={eyebrow}>Measured on mainnet, 14 November 2026</p>
      <p
        className={`${display.className} mt-6 text-7xl font-black tracking-[-0.04em] text-white lg:text-8xl`}
      >
        ~40s
      </p>
      <p className="mx-auto mt-5 max-w-xs text-[15px] leading-6 text-zinc-300">
        A real $1 cash-out reached a Nigerian bank account about 40 seconds after Face ID.
      </p>
      <p className="mx-auto mt-3 max-w-xs text-xs leading-5 text-zinc-500">
        One run, not a promise. On a slow day it has taken several minutes.
      </p>
    </article>
  );
}

export function Features() {
  return (
    <section className={`${gutter} flex flex-col gap-4 pt-16 lg:pt-24`}>
      <div className="grid gap-4 md:grid-cols-2">
        <Tile
          title="See every fee before you pay"
          body="What they receive, the rate after fees and each fee, on one screen. fliq asks every payout provider and picks the one where the most lands."
          shots={[screens.confirm]}
        />
        <Tile
          title="Proof it landed"
          body="The receipt shows the naira that arrived, how long it took and the bank's own NIP session reference."
          shots={[screens.receipt]}
        />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Tile
          title="Send to any Nigerian bank"
          body="Paste an account number and the bank finds the name before you can pay."
          shots={[screens.send]}
        />
        <Tile
          title="Add money in naira"
          body="Pay by bank transfer from your own bank app. You see the exact amount and roughly what lands first."
          shots={[screens.addMoney, screens.addMoneyPay]}
        />
      </div>
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        <Tile
          title="Receive from any app"
          body="USDC or USDT from a wallet or exchange on Base, Solana, Ethereum and more, with each network's time shown up front."
          shots={[screens.receive]}
          className="md:col-span-2 lg:col-span-1"
        />
        <LiveRate
          className={`${surface} flex flex-col items-center justify-center px-6 py-14 text-center transition-colors hover:border-white/20 sm:px-10`}
        />
        <MeasuredStat />
      </div>
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        <Tile
          title="No password, no seed phrase"
          body="Sign in with a passkey. No seed phrase, no gas, only dollars."
          icon={
            <Icon>
              <rect x="4" y="11" width="16" height="10" rx="2" />
              <path d="M8 11V7a4 4 0 0 1 8 0v4" />
            </Icon>
          }
          shots={[screens.welcome]}
        />
        <Tile
          title="Type dollars, see naira"
          body="The amount they get updates as you type, at the live rate after fees."
          icon={
            <Icon>
              <path d="M12 2v20" />
              <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
            </Icon>
          }
          shots={[screens.amount]}
        />
        <Tile
          title="AI agents pay inside your limits"
          body="An agent gets its own account and a policy on your balance: a cap per payout, a daily cap, optional countries, a cooldown and an expiry."
          icon={
            <Icon>
              <rect x="4" y="8" width="16" height="12" rx="2" />
              <path d="M12 8V4" />
              <path d="M9 14h.01M15 14h.01" />
            </Icon>
          }
          className="justify-center pb-12 md:col-span-2 lg:col-span-1"
        >
          <p className="mt-4 max-w-sm text-[15px] leading-6 text-zinc-400">
            A payment over the cap is refused before anything moves, and you can take the agent&apos;s access
            away in one step.
          </p>
          <div className="mt-8">
            <MarketingActionLink href="/agents" variant="secondary">
              How agents work
            </MarketingActionLink>
          </div>
        </Tile>
      </div>
    </section>
  );
}

const checks = [
  { what: "The live rate after every fee", where: "fliq.cash/rates", href: "/rates" },
  {
    what: "The same rate from the mainnet API",
    where: "curl -s https://api-mainnet-64d65ef4.up.railway.app/v1/rates/usdc/ngn",
    code: true,
  },
  {
    what: "The vault contract on mainnet",
    where: "fliq-vault.near on NearBlocks",
    href: "https://nearblocks.io/address/fliq-vault.near",
  },
  {
    what: "The tools AI agents use",
    where: "npx -y @fliqlabs/mcp",
    href: "https://www.npmjs.com/package/@fliqlabs/mcp",
    code: true,
  },
  { what: "Service health", where: "fliq.cash/status", href: "/status" },
];

function Panel({ title, intro, children }: { title: string; intro?: string; children: ReactNode }) {
  return (
    <section className={`${gutter} pt-4`}>
      <div className={`${surface} px-6 py-12 sm:px-10 lg:px-16 lg:py-16`}>
        <div className="mx-auto max-w-[1100px]">
          <h2 className={sectionTitle}>{title}</h2>
          {intro && <p className="mt-3 max-w-xl text-base leading-7 text-zinc-400">{intro}</p>}
          {children}
        </div>
      </div>
    </section>
  );
}

export function CheckIt() {
  return (
    <Panel title="Check it yourself" intro="Nothing to install. Each one is public.">
      <ul className="mt-8 divide-y divide-white/[0.07] rounded-[18px] border border-white/[0.07] bg-black/30">
        {checks.map((check) => {
          const value = check.code ? (
            <code className="font-mono text-xs break-all text-zinc-300 sm:text-[13px]">{check.where}</code>
          ) : (
            <span className="text-sm text-zinc-200">{check.where}</span>
          );
          return (
            <li
              key={check.what}
              className="flex flex-col gap-1.5 p-5 sm:flex-row sm:items-center sm:justify-between sm:gap-6"
            >
              <span className="text-sm text-zinc-400">{check.what}</span>
              {check.href ? (
                <Link href={check.href} className="hover:text-brand sm:text-right">
                  {value}
                </Link>
              ) : (
                value
              )}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

function Mark({ cell }: { cell: Cell }) {
  if (cell === "yes") {
    return (
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="#34d399"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        role="img"
        aria-label="Yes"
      >
        <path d="M20 6 9 17l-5-5" />
      </svg>
    );
  }
  return <span className="text-xs text-zinc-500">{cell === "rate-only" ? "Rate only" : "Not listed"}</span>;
}

export function Compare() {
  return (
    <Panel
      title="How fliq compares"
      intro="Apps people in Nigeria use to hold dollars, checked against what each says on its own website."
    >
      <div className="mt-8 overflow-x-auto rounded-[18px] border border-white/[0.07] bg-black/30">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead>
            <tr className="border-b border-white/[0.07]">
              <th scope="col" className="p-4 font-normal text-zinc-500">
                What matters
              </th>
              <th scope="col" className="bg-white/[0.04] p-4 text-center font-semibold text-white">
                fliq
              </th>
              {competitors.map((app) => (
                <th key={app.key} scope="col" className="p-4 text-center font-normal text-zinc-300">
                  {app.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.07]">
            {compareRows.map((row) => (
              <tr key={row.label}>
                <th scope="row" className="p-4 font-normal text-zinc-200">
                  {row.label}
                </th>
                <td className="bg-white/[0.04] p-4">
                  <div className="flex justify-center">
                    <Mark cell={row.fliq} />
                  </div>
                </td>
                {competitors.map((app) => (
                  <td key={app.key} className="p-4">
                    <div className="flex justify-center">
                      <Mark cell={row[app.key]} />
                    </div>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-4 text-xs leading-5 text-zinc-500">
        Not listed means we could not find it on that company&apos;s own website or help center on {checkedOn}
        .
      </p>
      <details className="mt-3 text-xs text-zinc-500">
        <summary className="cursor-pointer text-zinc-400 hover:text-white">Sources</summary>
        <ul className="mt-3 space-y-3">
          {compareSources.map((source) => (
            <li key={source.app}>
              <span className="text-zinc-300">{source.app}</span>
              <ul className="mt-1 space-y-1">
                {source.links.map((link) => (
                  <li key={link.href}>
                    <a
                      href={link.href}
                      target="_blank"
                      rel="noreferrer"
                      className="underline decoration-zinc-700 underline-offset-2 hover:text-white"
                    >
                      {link.label}
                    </a>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </details>
    </Panel>
  );
}

const questions = [
  {
    q: "Does fliq hold my money?",
    a: "No. Your USDC sits in your own balance inside a contract on NEAR, not in a company wallet. It only pays an order that you, or an agent you set limits for, sign. fliq can reserve an amount and report its status, but cannot send your USDC anywhere else.",
  },
  {
    q: "What happens if a payout fails?",
    a: "The money is reserved, not spent, until the provider confirms the bank transfer. A failed payout releases the reservation, and a refund from the provider is credited back once, checked against the contract's real USDC balance.",
  },
  {
    q: "Which countries can I send to?",
    a: "Nigeria, with real payouts to banks like OPay, GTBank and Kuda. Kenya quotes live and uses the same route, but no real payout to M-Pesa has been made yet.",
  },
  {
    q: "What does it cost?",
    a: "You see it before you pay. The confirm screen shows what they receive, the rate after fees and each fee, and fliq picks the provider where the most lands in the account.",
  },
  {
    q: "Do I need a crypto wallet?",
    a: "No. You sign in with a passkey. There is no seed phrase and no gas to pay, so you only ever hold dollars. You can still receive USDC from a wallet or exchange if you have one.",
  },
];

export function Faq() {
  return (
    <div className="pb-24 lg:pb-32">
      <Panel title="Questions">
        <dl className="mt-8 divide-y divide-white/[0.07] border-t border-white/[0.07]">
          {questions.map((item) => (
            <div key={item.q} className="grid gap-2 py-6 md:grid-cols-[1fr_1.4fr] md:gap-10">
              <dt className="text-base font-semibold text-white">{item.q}</dt>
              <dd className="text-sm leading-6 text-zinc-400">{item.a}</dd>
            </div>
          ))}
        </dl>
      </Panel>
    </div>
  );
}
