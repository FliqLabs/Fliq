import type { Metadata } from "next";
import Link from "next/link";
import type { CSSProperties } from "react";
import { PublicPage } from "../components/public-page";
import { ScrollTitle, Words } from "../landing/scroll-title";
import { landingContainer, lead, pageTitle, pill } from "../landing/styles";

export const metadata: Metadata = {
  title: "Pricing | Fliq",
  description: "Free to build. Pay when it moves money. Explore Fliq’s Sandbox, Build, and Scale plans.",
};

const plans = [
  {
    name: "Sandbox",
    price: "$0",
    description: "Every endpoint with test providers. Nothing real moves.",
    features: ["Unlimited test payouts", "Webhooks and replay", "MCP server", "Public rate index"],
    action: "Get a sandbox key",
    href: "/dashboard",
    panel: "bg-[#ebe6ff]",
    button: pill.primary,
  },
  {
    name: "Build",
    price: "To be confirmed",
    description: "Live routing to available providers. Contact us for pricing.",
    features: [
      "Available-provider routing",
      "Account name verification",
      "Receipts with bank references",
      "Agent keys with on-chain caps",
      "Plan-based usage limits",
    ],
    action: "Go live after KYB",
    href: "/dashboard",
    panel: "bg-accent text-white",
    button: pill.light,
  },
  {
    name: "Scale",
    price: "Custom",
    description: "Volume pricing, bulk payouts, higher rate limits and a settlement SLA.",
    features: [
      "Bulk endpoint",
      "Dedicated corridors",
      "Priority provider routing",
      "SLA and support channel",
    ],
    action: "Talk to us",
    href: "/join-waitlist",
    panel: "bg-ink text-white",
    button: pill.light,
  },
];

const quoteLines = [
  { sign: "", name: "Provider rate", note: "What the provider pays for each dollar" },
  { sign: "−", name: "Provider fee", note: "What they charge to pay out" },
  { sign: "−", name: "Network fee", note: "What the transfer costs" },
  { sign: "−", name: "fliq's share", note: "Inside the provider spread" },
];

function Plans() {
  return (
    <div className="mt-14 grid overflow-clip rounded-[32px] sm:rounded-[44px] lg:mt-20 lg:grid-cols-3">
      {plans.map(({ name, price, description, features, action, href, panel, button }) => (
        <article
          key={name}
          aria-labelledby={`plan-${name.toLowerCase()}`}
          className={`flex flex-col p-7 sm:p-9 lg:min-h-[600px] ${panel}`}
        >
          <h2 id={`plan-${name.toLowerCase()}`} className="text-[20px] font-medium tracking-[-0.03em]">
            {name}
          </h2>
          <p className="mt-8 text-[clamp(44px,4.6vw,62px)] leading-[0.98] font-medium tracking-[-0.06em] lg:min-h-[2lh]">
            {price}
          </p>
          <p className="mt-5 text-[15px] leading-[1.55] opacity-80">{description}</p>
          <ul className="mt-7 mb-10 text-[15px]">
            {features.map((feature) => (
              <li key={feature} className="border-t border-current/15 py-2.5">
                {feature}
              </li>
            ))}
          </ul>
          <Link href={href} className={`${button} mt-auto h-12 self-start px-6 text-[15px]`}>
            {action}
          </Link>
        </article>
      ))}
    </div>
  );
}

function QuoteBreakdown() {
  return (
    <section className="grid gap-12 pt-28 lg:grid-cols-[1fr_1.35fr] lg:gap-16 lg:pt-40">
      <div>
        <ScrollTitle className="max-w-[440px]">Every fee is on the quote</ScrollTitle>
        <p className={`${lead} mt-5 max-w-[380px]`}>
          You see each line before anything is sent, in the app and in the API.
        </p>
      </div>
      <dl>
        {quoteLines.map(({ sign, name, note }, index) => (
          <div
            key={name}
            style={{ "--i": index } as CSSProperties}
            className="reveal grid grid-cols-[28px_1fr] items-baseline gap-x-3 border-b border-black/[0.08] py-6 sm:grid-cols-[28px_1fr_1fr]"
          >
            <span aria-hidden="true" className="text-[24px] text-accent">
              {sign}
            </span>
            <dt className="text-[24px] font-medium tracking-[-0.035em]">
              {sign && <span className="sr-only">Minus </span>}
              {name}
            </dt>
            <dd className="col-start-2 text-[15px] text-ink-soft sm:col-start-3">{note}</dd>
          </div>
        ))}
        <div className="reveal mt-4 grid grid-cols-[28px_1fr] items-baseline gap-x-3 rounded-[22px] bg-[#d2c4ff] py-6 pr-5 sm:grid-cols-[28px_1fr_1fr]">
          <span aria-hidden="true" className="pl-3 text-[24px]">
            =
          </span>
          <dt className="text-[24px] font-medium tracking-[-0.035em]">What lands</dt>
          <dd className="col-start-2 text-[15px] sm:col-start-3">The amount they receive</dd>
        </div>
      </dl>
    </section>
  );
}

export default function PricingPage() {
  return (
    <PublicPage>
      <div className={`${landingContainer} pt-32 pb-28 lg:pt-40 lg:pb-40`}>
        <div className="lg:flex lg:items-end lg:justify-between lg:gap-12">
          <h1 className={`${pageTitle} max-w-[820px]`}>
            <Words text="Free to build. Pay when money moves." className="hero-word" />
          </h1>
          <p className={`${lead} mt-6 max-w-[340px] lg:mt-0 lg:pb-2`}>
            The rate you see is the rate the user gets. These plans are for teams building on the API.
          </p>
        </div>
        <Plans />
        <QuoteBreakdown />
      </div>
    </PublicPage>
  );
}
