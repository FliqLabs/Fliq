import Image from "next/image";
import type { CSSProperties, ReactNode } from "react";
import { DeviceFrame } from "./device-frame";
import { ScrollTitle } from "./scroll-title";
import { landingContainer } from "./styles";

const panel =
  "rounded-[22px] bg-white shadow-[0_28px_56px_-24px_rgba(40,25,130,0.38),0_0_0_1px_rgba(13,13,18,0.05)]";

function FeatureCard({
  title,
  body,
  wide = false,
  background,
  children,
}: {
  title: string;
  body: string;
  wide?: boolean;
  background: string;
  children: ReactNode;
}) {
  return (
    <li className={`rise-card ${wide ? "lg:col-span-2" : ""}`}>
      <article
        className={`relative flex h-[500px] flex-col overflow-clip rounded-[28px] border border-black/[0.07] transition-[translate,box-shadow] duration-300 hover:-translate-y-1 hover:shadow-[0_32px_64px_-40px_rgba(40,25,130,0.45)] motion-reduce:transition-none motion-reduce:hover:translate-y-0 ${background}`}
      >
        <div className="relative z-10 px-6 pt-6 sm:px-7 sm:pt-7">
          <h3 className="text-[21px] leading-[1.2] font-medium tracking-[-0.03em]">{title}</h3>
          <p className="mt-2 max-w-[380px] text-[15px] leading-[1.5] tracking-[-0.01em] text-ink-soft">
            {body}
          </p>
        </div>
        {children}
      </article>
    </li>
  );
}

function ScreenPhone({ src, alt, height }: { src: string; alt: string; height: number }) {
  return (
    <DeviceFrame className="drift w-[272px] shrink-0 [--drift:28px]">
      <div className="min-h-[540px]">
        <Image
          src={src}
          alt={alt}
          width={720}
          height={height}
          sizes="272px"
          className="block h-auto w-full"
        />
      </div>
    </DeviceFrame>
  );
}

function SendVisual() {
  return (
    <div className="relative mt-8 flex flex-1 justify-center gap-10 px-7 sm:justify-start sm:pl-12 lg:gap-14">
      <ScreenPhone
        src="/landing/app/send.webp"
        alt="The Send screen, with saved bank accounts and wallets"
        height={1566}
      />
      <div aria-hidden="true" className="mt-6 hidden min-w-0 flex-1 flex-col gap-3 sm:flex">
        <div className={`${panel} p-5`}>
          <p className="text-[13px] text-ink-soft">To</p>
          <div className="mt-2 flex items-center gap-3">
            <Image src="/app/gtbank.webp" alt="" width={36} height={36} className="size-9 rounded-full" />
            <div>
              <p className="text-[15px] font-medium tracking-[-0.02em]">Dara Okonkwo</p>
              <p className="text-[13px] text-ink-soft">GTBank · 6789</p>
            </div>
          </div>
          <p className="mt-5 text-[34px] leading-none font-medium tracking-[-0.03em] tabular-nums">₦68,816</p>
          <p className="mt-3 flex items-center gap-2 text-[13px] text-ink-soft">
            <span className="size-2 rounded-full bg-emerald-500" />
            Landed in the account
          </p>
        </div>
        <div className={`${panel} flex items-center gap-3 px-5 py-4`}>
          <span className="grid size-9 place-items-center rounded-full bg-[#ebe6ff] text-sm font-medium text-accent">
            D
          </span>
          <div>
            <p className="text-[15px] font-medium tracking-[-0.02em]">@dara</p>
            <p className="text-[13px] text-ink-soft">Or just their fliq name</p>
          </div>
        </div>
      </div>
    </div>
  );
}

type Spot = { radius: number; angle: number };

const networks: { name: string; src: string; phone: Spot; desktop: Spot }[] = [
  {
    name: "Base",
    src: "/landing/tokens/base.webp",
    phone: { radius: 126, angle: 188 },
    desktop: { radius: 295, angle: 198 },
  },
  {
    name: "Ethereum",
    src: "/landing/tokens/ethereum.webp",
    phone: { radius: 126, angle: 242 },
    desktop: { radius: 200, angle: 221 },
  },
  {
    name: "Arbitrum",
    src: "/landing/tokens/arbitrum.webp",
    phone: { radius: 126, angle: 298 },
    desktop: { radius: 200, angle: 319 },
  },
  {
    name: "NEAR",
    src: "/landing/tokens/near.webp",
    phone: { radius: 126, angle: 352 },
    desktop: { radius: 295, angle: 342 },
  },
  {
    name: "Tron",
    src: "/landing/tokens/tron.webp",
    phone: { radius: 126, angle: 58 },
    desktop: { radius: 200, angle: 38 },
  },
  {
    name: "Solana",
    src: "/landing/tokens/solana.webp",
    phone: { radius: 126, angle: 122 },
    desktop: { radius: 200, angle: 142 },
  },
];

const rings = [
  "size-[252px] md:size-[230px]",
  "hidden size-[400px] md:block",
  "size-[420px] md:size-[590px]",
  "size-[800px]",
];

function offset({ radius, angle }: Spot) {
  const radians = (angle * Math.PI) / 180;
  return {
    x: `${Math.round(radius * Math.cos(radians))}px`,
    y: `${Math.round(radius * Math.sin(radians))}px`,
  };
}

function orbitStyle(phone: Spot, desktop: Spot, index: number) {
  const small = offset(phone);
  const large = offset(desktop);
  return {
    "--x": small.x,
    "--y": small.y,
    "--x-md": large.x,
    "--y-md": large.y,
    animationDelay: `${index * -1.3}s`,
  } as CSSProperties;
}

function NetworksVisual() {
  return (
    <div className="relative flex-1">
      <div className="absolute inset-0 [mask-image:radial-gradient(closest-side,#000_55%,transparent)]">
        {rings.map((size) => (
          <span
            key={size}
            aria-hidden="true"
            className={`absolute top-[46%] left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-accent/20 ${size}`}
          />
        ))}
      </div>
      <ul aria-label="Networks you can receive from">
        {networks.map(({ name, src, phone, desktop }, index) => (
          <li
            key={name}
            style={orbitStyle(phone, desktop, index)}
            className="absolute top-[calc(46%+var(--y))] left-[calc(50%+var(--x))] -mt-7 -ml-7 grid size-14 animate-float place-items-center rounded-full bg-white shadow-[0_16px_32px_-12px_rgba(40,25,130,0.35),0_0_0_1px_rgba(13,13,18,0.05)] motion-reduce:animate-none md:top-[calc(46%+var(--y-md))] md:left-[calc(50%+var(--x-md))]"
          >
            <Image src={src} alt={name} width={34} height={34} className="size-[34px] rounded-full" />
          </li>
        ))}
      </ul>
      <div
        aria-hidden="true"
        className={`${panel} absolute top-[46%] left-1/2 w-[168px] -translate-x-1/2 -translate-y-1/2 px-5 py-5 text-center`}
      >
        <Image
          src="/landing/tokens/usdc.webp"
          alt=""
          width={36}
          height={36}
          className="mx-auto size-9 rounded-full"
        />
        <p className="mt-3 text-[34px] leading-none font-medium tracking-[-0.05em]">$100</p>
        <p className="mt-2 text-[13px] text-ink-soft">Your balance</p>
      </div>
    </div>
  );
}

export function Features() {
  return (
    <section id="features" className={`${landingContainer} scroll-mt-4 py-24 lg:py-36`}>
      <div className="reveal max-w-[600px]">
        <ScrollTitle>One balance, every way in and out</ScrollTitle>
        <p className="mt-5 max-w-[480px] text-[17px] leading-[1.55] tracking-[-0.01em] text-ink-soft">
          Bring money in, hold it in dollars, and send it home. One account, no seed phrase.
        </p>
      </div>
      <ul className="mt-12 grid gap-4 lg:mt-16 lg:grid-cols-3">
        <FeatureCard
          wide
          title="Send to a bank, mobile wallet or fliq name"
          body="Pick who gets paid and check the details before any money moves."
          background="bg-[radial-gradient(90%_90%_at_100%_100%,#c9baff_0%,#ebe6ff_45%,#fff_85%)]"
        >
          <SendVisual />
        </FeatureCard>
        <FeatureCard
          title="See every fee first"
          body="What lands, the rate and each fee, on one screen."
          background="bg-[radial-gradient(120%_70%_at_50%_100%,#d2c4ff_0%,#f1edff_60%,#fff_100%)]"
        >
          <div className="mt-8 flex justify-center">
            <ScreenPhone
              src="/landing/app/confirm.webp"
              alt="The Confirm screen: 68,816 naira received, the rate after fees, the fee and the best of 4 routes"
              height={1051}
            />
          </div>
        </FeatureCard>
        <FeatureCard
          title="Top up by bank transfer"
          body="Pay in naira from a Nigerian bank and hold it as dollars."
          background="bg-[radial-gradient(120%_70%_at_50%_100%,#c6ccff_0%,#eef0ff_60%,#fff_100%)]"
        >
          <div className="mt-8 flex justify-center">
            <ScreenPhone
              src="/landing/app/add-money.webp"
              alt="The Add money screen: 5,000 naira gets you about $3.57"
              height={1566}
            />
          </div>
        </FeatureCard>
        <FeatureCard
          wide
          title="Receive from any network"
          body="Get USDC or USDT from a wallet or exchange. It all lands in one dollar balance."
          background="bg-[radial-gradient(80%_80%_at_50%_72%,#dcd2ff_0%,#f1edff_55%,#fff_100%)]"
        >
          <NetworksVisual />
        </FeatureCard>
      </ul>
    </section>
  );
}
