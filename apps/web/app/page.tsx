import { MarketingShell } from "./components/marketing-shell";
import { CheckIt, Compare, Faq, Features, ProofHero } from "./landing/proof";

export default function HomePage() {
  return (
    <MarketingShell>
      <div className="flow-root overflow-x-clip bg-[linear-gradient(180deg,#0b0b0b_0%,#0b0b0b_40%,#000_100%)]">
        <main>
          <ProofHero />
          <Features />
          <CheckIt />
          <Compare />
          <Faq />
        </main>
      </div>
    </MarketingShell>
  );
}
