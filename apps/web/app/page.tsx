import { PublicPage } from "./components/public-page";
import { AgentsSection } from "./landing/agents-section";
import { CashOut } from "./landing/cash-out";
import { Closing } from "./landing/closing";
import { Comparison } from "./landing/comparison";
import { CurrencyWall } from "./landing/currency-wall";
import { Developers } from "./landing/developers";
import { Faq } from "./landing/faq";
import { Features } from "./landing/features";
import { Hero } from "./landing/hero";
import { Proof } from "./landing/proof";
import { Safety } from "./landing/safety";

export default function HomePage() {
  return (
    <PublicPage>
      <Hero />
      <CurrencyWall />
      <Features />
      <AgentsSection />
      <CashOut />
      <Proof />
      <Safety />
      <Developers />
      <Comparison />
      <Faq />
      <Closing />
    </PublicPage>
  );
}
