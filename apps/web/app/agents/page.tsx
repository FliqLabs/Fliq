import type { Metadata } from "next";
import Link from "next/link";
import type { CSSProperties } from "react";
import { PublicPage } from "../components/public-page";
import { ScrollTitle, Words } from "../landing/scroll-title";
import { landingContainer, lead, pageTitle, pill } from "../landing/styles";
import { AgentsLive } from "./agents-live";
import { LimitTester } from "./limit-tester";

export const metadata: Metadata = {
  title: "Agents | Fliq",
  description: "Give AI agents a wallet with spending limits enforced by the Fliq vault on NEAR.",
};

const rules = [
  { title: "How much in a day", body: "A daily cap. Once it is used up, the next payment is refused." },
  { title: "How much at once", body: "A cap on each payment, so one bad request can't empty the day." },
  { title: "Where it can go", body: "Pick the currencies, and keep the agent to accounts you have saved." },
  { title: "When it stops", body: "Every key has an end date, and you can revoke it sooner." },
];

const config = `{
  "mcpServers": {
    "fliq": {
      "command": "npx",
      "args": ["-y", "@fliqlabs/mcp"],
      "env": {
        "FLIQ_API_KEY": "rt_test_..."
      }
    }
  }
}`;

function Hero() {
  return (
    <div className={`${landingContainer} pt-32 lg:pt-40`}>
      <div className="lg:flex lg:items-end lg:justify-between lg:gap-12">
        <h1 className={`${pageTitle} max-w-[800px]`}>
          <Words text="Let your agent pay. Within limits." className="hero-word" />
        </h1>
        <div className="mt-6 max-w-[360px] lg:mt-0 lg:pb-2">
          <p className={lead}>
            An agent gets its own key, never yours. The fliq vault on NEAR checks every payout against the
            caps you set.
          </p>
          <div className="mt-6 flex flex-wrap gap-2.5">
            <Link href="#setup" className={`${pill.primary} h-12 px-6 text-[15px]`}>
              Connect an agent
            </Link>
            <Link href="/wallet/agents" className={`${pill.secondary} h-12 px-6 text-[15px]`}>
              Make a key
            </Link>
          </div>
        </div>
      </div>
      <div className="mt-14 lg:mt-20">
        <LimitTester />
        <p className="mt-4 text-[13px] text-ink-soft">
          An example with made-up limits. Nothing is sent. You choose your own in the app.
        </p>
      </div>
    </div>
  );
}

function Rules() {
  return (
    <section className={`${landingContainer} py-28 lg:py-40`}>
      <ScrollTitle className="max-w-[640px]">You write the rules. It can&apos;t change them.</ScrollTitle>
      <dl className="mt-12 border-t border-black/[0.08] lg:mt-16">
        {rules.map(({ title, body }, index) => (
          <div
            key={title}
            style={{ "--i": index } as CSSProperties}
            className="reveal grid gap-2 border-b border-black/[0.08] py-7 lg:grid-cols-2 lg:items-baseline lg:py-9"
          >
            <dt className="text-[26px] leading-tight font-medium tracking-[-0.04em] lg:text-[36px]">
              {title}
            </dt>
            <dd className={`${lead} max-w-[440px]`}>{body}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-5 max-w-[620px] text-[13px] leading-[1.6] text-ink-soft">
        Caps and currencies are part of the agent&apos;s policy in the vault. The saved-accounts rule is
        checked by the fliq API.
      </p>
    </section>
  );
}

function Setup() {
  return (
    <section id="setup" data-surface="dark" className="bg-night text-white">
      <div className={`${landingContainer} grid gap-12 py-24 lg:grid-cols-2 lg:gap-16 lg:py-36`}>
        <div className="flex flex-col items-start">
          <ScrollTitle>One block to connect</ScrollTitle>
          <p className="mt-5 max-w-[440px] text-[17px] leading-[1.55] tracking-[-0.01em] text-white/70">
            Paste this into your MCP client and swap in your own workspace API key. Your agent can then quote
            cash-outs, check accounts, make payments and follow them.
          </p>
          <div className="mt-8 flex flex-wrap gap-2.5">
            <Link href="/dashboard" className={`${pill.light} h-12 px-6 text-[15px]`}>
              Get an API key
            </Link>
            <Link href="/docs/agents" className={`${pill.ghost} h-12 px-6 text-[15px]`}>
              Read the agent docs
            </Link>
          </div>
        </div>
        <pre
          tabIndex={0}
          aria-label="MCP configuration"
          className="overflow-x-auto rounded-[28px] bg-white/[0.06] p-6 font-mono text-[14px] leading-[1.75] text-[#d2c4ff] focus-visible:outline-2 focus-visible:outline-white sm:p-9"
        >
          <code>{config}</code>
        </pre>
      </div>
    </section>
  );
}

function YourAgents() {
  return (
    <section
      id="agent-key"
      className={`${landingContainer} grid gap-12 py-28 lg:grid-cols-2 lg:gap-16 lg:py-40`}
    >
      <div>
        <ScrollTitle className="max-w-[460px]">See what each one spends</ScrollTitle>
        <p className={`${lead} mt-5 max-w-[420px]`}>
          Sign in to see your agents here, with their real limits and what is left today. You add or change
          one in your wallet, and approve it yourself.
        </p>
        <Link href="/wallet/agents" className={`${pill.primary} mt-8 h-12 px-6 text-[15px]`}>
          Open agent settings
        </Link>
      </div>
      <AgentsLive />
    </section>
  );
}

export default function AgentsPage() {
  return (
    <PublicPage>
      <Hero />
      <Rules />
      <Setup />
      <YourAgents />
    </PublicPage>
  );
}
