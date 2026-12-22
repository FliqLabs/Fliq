import type { Metadata } from "next";
import { Inter, Outfit } from "next/font/google";
import { SiteHeader } from "../components/site-header";
import { SiteFooter } from "../components/site-footer";
import { siteContainer } from "../components/site-container";

const inter = Inter({ subsets: ["latin"] });
const outfit = Outfit({ subsets: ["latin"], weight: "700" });

export const metadata: Metadata = {
  title: "Terms of Service | fliq",
  description: "The rules for using fliq: your dollar balance, payments, Earn, agents, fees, limits and what we are responsible for.",
};

const UPDATED = "22 December 2026";
const CONTACT_URL = "https://github.com/FliqLabs/Fliq/issues";

type Section = { title: string; paragraphs?: string[]; items?: string[] };

const sections: Section[] = [
  {
    title: "Who we are",
    paragraphs: [
      "fliq is run by Entrypoint Labs (\"we\", \"us\"). These terms cover the fliq app and the website at fliq.cash. By creating an account or using fliq you agree to them. If you do not agree, do not use fliq.",
      "How we handle your data is set out in our Privacy Policy at fliq.cash/privacy.",
    ],
  },
  {
    title: "Who can use fliq",
    items: [
      "You must be 18 or older and able to enter into a binding agreement.",
      "You must give us true details and keep them up to date.",
      "You may not use fliq if the law where you live forbids it, or if you are named on a sanctions list.",
      "One person, one account. You are responsible for everything done with your account.",
    ],
  },
  {
    title: "Your dollar balance",
    paragraphs: [
      "Your balance is held as USDC, a US dollar stablecoin, on the Solana blockchain. It sits in a wallet secured by your passkey, set up through Turnkey, a wallet infrastructure provider. We do not hold your money. Money can only leave your wallet after you approve it on your device, or through an agent within the limits you set.",
      "USDC is issued by a third party, not by us. Its value depends on its issuer keeping it backed one to one with US dollars. Your balance is not a bank deposit and is not covered by any deposit insurance scheme.",
    ],
  },
  {
    title: "Keeping your account safe",
    items: [
      "Your passkey and your device are the keys to your money. Keep your device locked and do not share access to it.",
      "We cannot reverse a payment you approved, and we cannot recover a passkey you have lost on every device. Turn on account backup where the app offers it.",
      "Tell us straight away if you think someone else has used your account.",
    ],
  },
  {
    title: "Adding money",
    items: [
      "You can add money by bank transfer in naira. The naira is converted to dollars at the rate shown before you pay, and the dollars arrive in your balance.",
      "A third-party provider handles naira deposits and may ask you to verify yourself with it directly, under its own terms.",
      "You can also receive USDC from other wallets and exchanges on the networks the app lists. Always send on the network shown on your receive screen. Money sent on the wrong network, or to the wrong address, usually cannot be recovered, and we are not able to get it back for you.",
    ],
  },
  {
    title: "Sending money",
    items: [
      "You can pay other fliq users, send to wallets on the networks the app lists, and send to Nigerian bank accounts.",
      "Bank payouts are made by third-party payout providers. We choose the provider and show you what the recipient will receive before you confirm.",
      "Check the recipient before you confirm. Payments to a wallet or another fliq user are final once sent.",
      "For a bank payout, your money is reserved until the provider confirms the bank paid. If a payout fails, the reservation is released or the provider's refund is returned to your balance. Banks and providers can be slow or go down, and some delays are outside our control.",
    ],
  },
  {
    title: "Fees and rates",
    paragraphs: [
      "Every fee and the exchange rate are shown before you confirm. By confirming you agree to them. Rates move all the time, so a quote is only good for a short time and may need refreshing before you pay. We may change our fees, but a change never applies to a payment you have already confirmed.",
    ],
  },
  {
    title: "Earn",
    paragraphs: [
      "Earn lets you put dollars from your balance into third-party lending protocols to earn a return. We do not run these protocols and do not control them.",
    ],
    items: [
      "The rate is not fixed. It changes daily and can fall to zero.",
      "Lending carries risk. A protocol can be hacked, fail, or pause withdrawals, and you could lose some or all of what you put in.",
      "Money in Earn is not insured, is not a bank deposit and is not a savings account. Past rates do not promise future returns.",
      "Withdrawals depend on the protocol and can be delayed.",
      "Only put in what you can afford to lose. Nothing in fliq is financial advice.",
    ],
  },
  {
    title: "AI agents",
    paragraphs: [
      "You can let an AI agent pay on your behalf. An agent can only pay within the limits you set, such as a daily cap, a cap per payment and who it may pay. Changing those limits needs your passkey.",
      "You are responsible for the agents you connect and for every payment they make within your limits, as if you made it yourself. Remove an agent's access at any time in the app.",
    ],
  },
  {
    title: "Limits, holds and refusals",
    paragraphs: [
      "To protect you and to meet the law, we may set limits on how much you can add, send or cash out, and we may ask you to verify who you are. We may refuse, hold or delay a payment, or pause an account, if we suspect fraud, a scam, money laundering, a sanctions breach or other misuse, or if a provider or the law requires it. Where the law allows, we will tell you why.",
    ],
  },
  {
    title: "What you must not do",
    items: [
      "Use fliq for anything illegal, including fraud, scams, money laundering, terrorist financing or getting around sanctions.",
      "Use someone else's account or details, or open an account for someone else.",
      "Try to break, overload, copy or reverse engineer fliq, or get around its limits.",
    ],
  },
  {
    title: "Third parties and the blockchain",
    paragraphs: [
      "fliq relies on services we do not control: blockchains, the USDC issuer, wallet infrastructure, payout and deposit providers, banks and lending protocols. Their outages, fees, rules and failures can affect you. Blockchain transactions are public and permanent and cannot be undone by us or anyone else.",
    ],
  },
  {
    title: "No warranty",
    paragraphs: [
      "fliq is new and is provided \"as is\" and \"as available\". We do our best to keep it working and correct, but we do not promise it will always be available, error free or secure, or that any rate or return will be met. Please use small amounts while fliq is in beta.",
    ],
  },
  {
    title: "Our liability",
    paragraphs: [
      "As far as the law allows, we are not liable for indirect or consequential losses, lost profits, or losses caused by third parties, blockchains, lending protocols, your device, or a payment you approved. Our total liability to you for any claim is limited to the fees you paid fliq in the 12 months before the claim. Nothing in these terms limits liability that the law does not allow us to limit.",
    ],
  },
  {
    title: "Closing your account",
    paragraphs: [
      "You can stop using fliq and ask us to close your account at any time. Move your dollars out first. We may suspend or close your account if you break these terms, if the law requires it, or if we stop offering fliq. If we close your account, we will give you a fair chance to move your dollars out unless the law prevents it.",
    ],
  },
  {
    title: "Changes",
    paragraphs: [
      "If these terms change we will update this page and the date at the top. For a significant change we will tell you in the app. If you keep using fliq after a change, you accept the new terms.",
    ],
  },
];

export default function TermsPage() {
  return (
    <div className={`${inter.className} min-h-screen bg-[#161616] text-white`}>
      <SiteHeader activeHref="/terms" brandClassName={outfit.className} />
      <main className={`${siteContainer} pt-[120px] pb-[72px] sm:pt-[125px]`}>
        <article className="mx-auto max-w-[720px]">
          <h1 className="text-[clamp(34px,4vw,52px)] leading-[1.2] font-bold tracking-[-0.035em]">Terms of Service</h1>
          <p className="mt-4 text-sm text-[#a3a3a3]">Last updated {UPDATED}</p>
          {sections.map(({ title, paragraphs, items }) => (
            <section key={title} className="mt-10">
              <h2 className="text-xl font-semibold tracking-[-0.01em]">{title}</h2>
              {paragraphs?.map((text) => (
                <p key={text} className="mt-3 text-[16px] leading-[26px] text-[#c9c9c9]">
                  {text}
                </p>
              ))}
              {items && (
                <ul className="mt-3 list-disc space-y-2 pl-5 text-[16px] leading-[26px] text-[#c9c9c9]">
                  {items.map((text) => (
                    <li key={text}>{text}</li>
                  ))}
                </ul>
              )}
            </section>
          ))}
          <section className="mt-10">
            <h2 className="text-xl font-semibold tracking-[-0.01em]">Contact</h2>
            <p className="mt-3 text-[16px] leading-[26px] text-[#c9c9c9]">
              For any question about these terms, reach the fliq team at{" "}
              <a href={CONTACT_URL} className="text-white underline underline-offset-4">
                github.com/FliqLabs/Fliq/issues
              </a>
              . Do not post personal or account details in a public issue: say you have an account question and we will give you a private way to send them.
            </p>
          </section>
        </article>
      </main>
      <SiteFooter />
    </div>
  );
}
