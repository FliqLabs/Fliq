import Image from "next/image";
import Link from "next/link";
import { DeviceFrame } from "./device-frame";
import { landingContainer, pill } from "./styles";

export function Closing() {
  return (
    <section className="overflow-clip bg-[linear-gradient(180deg,#fff_0%,#ebe6ff_24%,#b7a3ff_62%,#7158ff_100%)]">
      <div className={`${landingContainer} flex flex-col items-center pt-20 text-center lg:pt-28`}>
        <h2 className="swell text-[clamp(72px,13vw,168px)] leading-[0.95] font-medium tracking-[-0.065em]">
          Money, moved.
        </h2>
        <p className="reveal mt-6 max-w-[440px] text-[17px] leading-[1.55] tracking-[-0.01em] text-ink/75">
          A dollar balance that pays out in local money. Open it with a passkey, no seed phrase.
        </p>
        <div className="mt-8 flex w-full flex-col justify-center gap-2.5 sm:w-auto sm:flex-row">
          <Link href="/dashboard" className={`${pill.primary} h-12 px-6 text-[15px]`}>
            Get started
          </Link>
          <Link href="/rates" className={`${pill.secondary} h-12 px-6 text-[15px]`}>
            See live rates
          </Link>
        </div>
        <DeviceFrame className="rise-card mt-16 -mb-28 w-[280px] sm:w-[300px]">
          <Image
            src="/landing/app/receipt.webp"
            alt="The fliq app showing a paid cash-out of 68,816 naira"
            width={720}
            height={1566}
            sizes="300px"
            className="block h-auto w-full"
          />
        </DeviceFrame>
      </div>
    </section>
  );
}
