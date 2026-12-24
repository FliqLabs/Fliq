import Image from "next/image";
import Link from "next/link";
import { FooterWordmark } from "./footer-wordmark";
import { landingContainer } from "./styles";

const groups = [
  {
    title: "Product",
    links: [
      { label: "Features", href: "/#features" },
      { label: "Currencies", href: "/#currencies" },
      { label: "Cash out", href: "/#cash-out" },
      { label: "Live rates", href: "/rates" },
      { label: "Pricing", href: "/pricing" },
    ],
  },
  {
    title: "Developers",
    links: [
      { label: "Docs", href: "/docs/quickstart" },
      { label: "AI agents", href: "/agents" },
      { label: "MCP on npm", href: "https://www.npmjs.com/package/@fliqlabs/mcp" },
      { label: "Status", href: "/status" },
    ],
  },
  {
    title: "Learn",
    links: [
      { label: "Safety", href: "/#safety" },
      { label: "Compare", href: "/#compare" },
      { label: "Questions", href: "/#faq" },
    ],
  },
  {
    title: "Legal",
    links: [
      { label: "Privacy", href: "/privacy" },
      { label: "Terms", href: "/terms" },
    ],
  },
];

export function LandingFooter() {
  return (
    <footer data-surface="dark" className="relative overflow-clip bg-night text-white">
      <div className={`${landingContainer} pt-20`}>
        <div className="grid gap-12 lg:grid-cols-[1fr_2fr]">
          <Link
            href="/"
            aria-label="Fliq home"
            className="flex h-fit w-fit items-center gap-2 text-2xl font-medium tracking-[-0.03em]"
          >
            <Image src="/logo.png" alt="" width={32} height={32} className="size-8" />
            fliq
          </Link>
          <nav aria-label="Footer navigation" className="grid grid-cols-2 gap-10 sm:grid-cols-4">
            {groups.map(({ title, links }) => (
              <div key={title}>
                <h2 className="text-[13px] font-medium">{title}</h2>
                <ul className="mt-4 space-y-3 text-sm text-white/65">
                  {links.map(({ label, href }) => (
                    <li key={label}>
                      <Link href={href} className="transition-colors hover:text-white">
                        {label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>
        <div className="mt-16 border-t border-white/10 pt-8 text-[13px] leading-[1.6] text-white/60">
          <p className="max-w-[720px]">
            fliq is not a bank. Your balance is USDC, a US dollar stablecoin, held on Solana in a wallet
            secured by your passkey. It is not a bank deposit and is not covered by deposit insurance. Bank
            payouts are made by third-party providers.
          </p>
          <p className="mt-4">Entrypoint Labs · MIT licence</p>
        </div>
      </div>
      <FooterWordmark />
    </footer>
  );
}
