import Link from "next/link";
import { ScrollTitle } from "./scroll-title";
import { landingContainer, pill } from "./styles";

const connect = `{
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

const rates = `$ curl -s https://api-mainnet-64d65ef4
    .up.railway.app/v1/rates/usdc/ngn

{
  "token": "usdc",
  "currency": "ngn",
  "rate": 1376.32,
  "rate_before_fees": 1383.2,
  "provider": "paycrest"
}`;

const publicLinks = [
  { label: "Live rates", href: "/rates" },
  { label: "Service status", href: "/status" },
  { label: "MCP on npm", href: "https://www.npmjs.com/package/@fliqlabs/mcp" },
];

function CodeCard({ tag, title, note, code }: { tag: string; title: string; note?: string; code: string }) {
  return (
    <div className="flex min-w-0 flex-col overflow-hidden rounded-[22px] bg-white text-ink">
      <div className="flex items-center gap-2.5 border-b border-black/[0.07] px-5 py-3.5 text-[13px]">
        <span className="rounded-md bg-ink px-2 py-0.5 font-mono text-[11px] text-white">{tag}</span>
        <span className="font-medium">{title}</span>
        {note && <span className="ml-auto text-ink-soft">{note}</span>}
      </div>
      <pre
        tabIndex={0}
        aria-label={title}
        className="flex-1 overflow-x-auto p-5 font-mono text-[13px] leading-[1.7] text-[#3b2fa3] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
      >
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function Developers() {
  return (
    <section
      id="developers"
      data-surface="dark"
      className="bg-night bg-[radial-gradient(rgba(165,148,255,0.16)_1px,transparent_1px)] [background-size:22px_22px] text-white"
    >
      <div className={`${landingContainer} py-24 lg:py-32`}>
        <div className="reveal mx-auto max-w-[680px] text-center">
          <ScrollTitle>Put cash-outs in your product</ScrollTitle>
          <p className="mx-auto mt-5 max-w-[500px] text-[17px] leading-[1.55] tracking-[-0.01em] text-white/70">
            One config block connects an assistant. One API quotes, checks and pays out in local money.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-2.5">
            <Link href="/docs/quickstart" className={`${pill.light} h-12 px-6 text-[15px]`}>
              Read the docs
            </Link>
            <Link href="/agents#setup" className={`${pill.ghost} h-12 px-6 text-[15px]`}>
              Connect your AI
            </Link>
          </div>
        </div>
        <div className="rise-card mx-auto mt-14 grid max-w-[960px] gap-4 lg:grid-cols-2">
          <CodeCard tag="MCP" title="Connect an assistant" code={connect} />
          <CodeCard tag="GET" title="Read the live rate" note="Example" code={rates} />
        </div>
        <ul className="mt-9 flex flex-wrap justify-center gap-x-7 gap-y-3 text-sm text-white/70">
          {publicLinks.map(({ label, href }) => (
            <li key={label}>
              <Link href={href} className="underline decoration-white/30 underline-offset-4 hover:text-white">
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
