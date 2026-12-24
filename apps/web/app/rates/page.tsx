import type { Metadata } from "next";
import { PublicPage } from "../components/public-page";
import { Words } from "../landing/scroll-title";
import { landingContainer, lead, pageTitle } from "../landing/styles";
import { RateLedger } from "./rate-ledger";

export const metadata: Metadata = {
  title: "USDC to local currency rates | fliq",
  description: "Compare after-fee USDC rates for the currencies fliq supports.",
};

export default function RatesIndexPage() {
  return (
    <PublicPage>
      <div className={`${landingContainer} pt-32 pb-28 lg:pt-40`}>
        <div className="mb-12 lg:mb-16 lg:flex lg:items-end lg:justify-between lg:gap-12">
          <h1 className={`${pageTitle} max-w-[760px]`}>
            <Words text="What your dollars land as" className="hero-word" />
          </h1>
          <p className={`${lead} mt-6 max-w-[360px] lg:mt-0 lg:pb-2`}>
            Live rates, after fees. Type an amount, then open a currency to see its history and who is
            quoting.
          </p>
        </div>
        <RateLedger />
        <p className="mt-10 max-w-[720px] text-[13px] leading-[1.6] text-ink-soft">
          Rates are quotes from licensed providers and refresh automatically. Amounts here are estimates; the
          final amount is fixed when you ask for a quote. Not financial advice.
        </p>
      </div>
    </PublicPage>
  );
}
