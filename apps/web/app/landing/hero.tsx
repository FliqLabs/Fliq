import Link from "next/link";
import { Device } from "./device";
import { HeroExchange } from "./hero-exchange";
import { Words } from "./scroll-title";
import { landingContainer, pill } from "./styles";

const recording = {
  src: "/landing/app/hero.mp4",
  poster: "/landing/app/hero-poster.webp",
  label: "The fliq app: finding @james, typing $3.20 and approving with Face ID, until the dollars are sent.",
  width: 384,
  height: 848,
};

export function Hero() {
  return (
    <section className={`${landingContainer} pt-32 lg:pt-36`}>
      <div className="text-center">
        <h1 className="text-[clamp(46px,7.4vw,96px)] leading-[0.96] font-medium tracking-[-0.06em] text-balance">
          <Words text="Dollars in. Local money out." className="hero-word" />
        </h1>
        <p className="mx-auto mt-6 max-w-[560px] animate-rise [animation-delay:420ms] motion-reduce:animate-none text-[17px] leading-[1.55] tracking-[-0.01em] text-ink-soft">
          Hold dollars in a wallet only you control. Pay a bank account or mobile wallet in five currencies,
          and see what lands before you send.
        </p>
        <div className="mt-8 flex animate-rise flex-col justify-center gap-2.5 [animation-delay:520ms] motion-reduce:animate-none sm:flex-row">
          <Link href="/dashboard" className={`${pill.primary} h-12 px-6 text-[15px]`}>
            Get started
          </Link>
          <Link href="/#features" className={`${pill.secondary} h-12 px-6 text-[15px]`}>
            See how it works
          </Link>
        </div>
      </div>
      <div className="mt-12 animate-rise [animation-delay:640ms] motion-reduce:animate-none lg:mt-14">
        <HeroExchange
          phone={<Device recording={recording} className="mx-auto -mb-20 w-[272px] lg:mb-0 lg:w-[292px]" />}
        />
      </div>
    </section>
  );
}
