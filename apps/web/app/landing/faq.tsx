import { ScrollTitle } from "./scroll-title";
import { landingContainer } from "./styles";

const questions = [
  {
    q: "Does fliq hold my money?",
    a: "No. Your dollars are USDC on Solana, in your own wallet secured by your passkey and set up through Turnkey, not in a company wallet. Money only moves when you approve it on your device, or when an agent pays within the limits you set.",
  },
  {
    q: "What happens if a payout fails?",
    a: "Your money is reserved until the provider confirms the bank paid. If a payout fails, the reservation is released, or the provider's refund goes back to your own wallet.",
  },
  {
    q: "Which currencies can I send?",
    a: "Five today: naira, Kenyan shillings, Ugandan shillings, Tanzanian shillings and Rwandan francs. Money lands in a bank account or a mobile wallet, depending on the country. Nigeria has been live the longest, with real payouts to banks like OPay, GTBank and Kuda. The others are newer, so start with a small amount.",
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
    <section
      id="faq"
      className={`${landingContainer} grid scroll-mt-4 gap-10 py-24 lg:grid-cols-[1fr_1.35fr] lg:gap-16 lg:py-36`}
    >
      <ScrollTitle className="max-w-[380px]">Questions, answered</ScrollTitle>
      <div className="reveal border-t border-black/[0.08]">
        {questions.map(({ q, a }, index) => (
          <details key={q} name="faq" open={index === 0} className="group border-b border-black/[0.08]">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-6 py-6 text-[17px] font-medium tracking-[-0.02em] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden">
              {q}
              <span
                aria-hidden="true"
                className="relative grid size-8 shrink-0 place-items-center rounded-full border border-black/10"
              >
                <span className="absolute h-[1.5px] w-3 bg-ink" />
                <span className="absolute h-3 w-[1.5px] bg-ink transition-transform group-open:rotate-90" />
              </span>
            </summary>
            <p className="max-w-[620px] pr-10 pb-7 text-[15px] leading-[1.6] text-ink-soft">{a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
