"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { CopyLink } from "./copy-link";
import { Converter } from "./converter";
import { ProviderTable } from "./provider-table";
import { RateChart } from "./rate-chart";
import {
  formatTime,
  isRateNotPublished,
  isRetryable,
  payoutCurrency,
  providerName,
  type Rate,
  rateKey,
} from "./rate-data";
import { currencies, formatPayout } from "../landing/currencies";
import { landingContainer, lead, pageTitle, pill } from "../landing/styles";
import { type Corridor, moneyFormatter, withTimeout } from "../lib/corridors";
import { ApiError, fliqApi } from "../lib/fliq-api";

type Format = (value: number) => string;

function CurrencyTabs({ current }: { current: string }) {
  return (
    <nav
      aria-label="Choose a currency"
      className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-1 sm:mx-0 sm:px-0"
    >
      {currencies.map(({ code, country }) => (
        <Link
          key={code}
          href={`/rates/${code}`}
          aria-current={code === current ? "page" : undefined}
          className="shrink-0 rounded-full border border-black/10 px-4 py-2 text-sm hover:border-black/30 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent aria-[current=page]:border-ink aria-[current=page]:bg-ink aria-[current=page]:text-white"
        >
          {country}
        </Link>
      ))}
    </nav>
  );
}

function rateNote(corridor: Corridor, format: Format, rate: Rate | undefined, error: unknown) {
  const paidOut = payoutCurrency(corridor.code) !== undefined;
  if (rate) {
    const quote = `$1 is ${format(rate.rate)} after fees, via ${providerName(rate.provider)}.`;
    return paidOut ? quote : `${quote} fliq does not pay out in ${corridor.currency} yet.`;
  }
  if (!error) return "Checking the rate…";
  if (!isRateNotPublished(error))
    return error instanceof ApiError ? error.message : "Rate unavailable right now.";
  return paidOut
    ? "You can send this today. The app shows the rate before you pay."
    : `fliq does not pay out in ${corridor.currency} yet.`;
}

function difference(rate: number, reference: number) {
  const percent = ((rate - reference) / reference) * 100;
  if (percent === 0) return "Level with fliq's rate";
  return `fliq is ${Math.abs(percent).toFixed(2)}% ${percent > 0 ? "above" : "below"}`;
}

function rateFacts(rate: Rate, corridor: Corridor, format: Format) {
  const { change_24h: change, official, p2p } = rate;
  return [
    { label: "Providers quoting", value: String(rate.providers_quoting) },
    { label: "Updated", value: formatTime(rate.fetched_at, corridor), detail: corridor.cityTime },
    ...(change === undefined
      ? []
      : [{ label: "24h change", value: `${change >= 0 ? "+" : ""}${(change * 100).toFixed(2)}%` }]),
    ...(official
      ? [
          {
            label: corridor.officialReference,
            value: format(official.rate),
            detail: difference(rate.rate, official.rate),
          },
        ]
      : []),
    ...(p2p
      ? [{ label: corridor.p2pReference, value: format(p2p.rate), detail: difference(rate.rate, p2p.rate) }]
      : []),
  ];
}

function RateFacts({ rate, corridor, format }: { rate: Rate; corridor: Corridor; format: Format }) {
  return (
    <dl className="flex flex-wrap gap-x-14 gap-y-6">
      {rateFacts(rate, corridor, format).map(({ label, value, detail }) => (
        <div key={label}>
          <dt className="text-[13px] text-ink-soft">{label}</dt>
          <dd className="mt-1 text-[22px] font-medium tracking-[-0.03em] tabular-nums">{value}</dd>
          {detail && <dd className="text-[13px] text-ink-soft">{detail}</dd>}
        </div>
      ))}
    </dl>
  );
}

function ShareLinks({ corridor }: { corridor: Corridor }) {
  const url = `https://fliq.cash/rates/${corridor.code}`;
  const text = `Compare USDC to ${corridor.currency} rates on fliq`;
  return (
    <div className="flex gap-2">
      <CopyLink url={url} />
      <a
        href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`}
        target="_blank"
        rel="noreferrer"
        className={`${pill.secondary} h-10 px-4 text-sm`}
      >
        Share on X
      </a>
    </div>
  );
}

function ApiPanel({ rate, corridor }: { rate: Rate; corridor: Corridor }) {
  return (
    <section
      data-surface="dark"
      className="grid gap-10 rounded-[32px] bg-night p-6 text-white sm:rounded-[44px] sm:p-12 lg:grid-cols-2 lg:gap-16"
    >
      <div className="flex flex-col items-start">
        <h2 className="text-[32px] leading-[1.06] font-medium tracking-[-0.045em] sm:text-[40px]">
          The same rate, in one request
        </h2>
        <p className="mt-4 max-w-[420px] text-[17px] leading-[1.55] text-white/70">
          The public API returns the rate, the provider and the time it was fetched.
        </p>
        <p className="mt-6 font-mono text-[13px] break-all text-[#d2c4ff]">{`GET /v1/rates/usdc/${corridor.code}`}</p>
        <Link href="/docs/rates" className={`${pill.light} mt-8 h-12 px-6 text-[15px]`}>
          Read the rates docs
        </Link>
      </div>
      <pre
        tabIndex={0}
        aria-label="Live API response"
        className="overflow-x-auto rounded-[22px] bg-white/[0.06] p-5 font-mono text-[13px] leading-[1.7] text-[#d2c4ff] focus-visible:outline-2 focus-visible:outline-white"
      >
        {JSON.stringify(rate, null, 2)}
      </pre>
    </section>
  );
}

export function RatesPageClient({ corridor }: { corridor: Corridor }) {
  const money = moneyFormatter(corridor);
  const currency = payoutCurrency(corridor.code);
  const format = (value: number) => (currency ? formatPayout(currency, value, 2) : money.format(value));
  const {
    data: rate,
    error,
    refetch,
  } = useQuery({
    queryKey: rateKey(corridor.code),
    queryFn: () => fliqApi<Rate>(`rates/usdc/${corridor.code}`, withTimeout()),
    staleTime: 10_000,
    refetchInterval: (query) => (query.state.status === "error" ? 60_000 : 10_000),
    retry: (failureCount, failure) => isRetryable(failure) && failureCount < 1,
  });
  const notPublished = !rate && isRateNotPublished(error);

  return (
    <div className={`${landingContainer} pt-32 pb-28 lg:pt-36`}>
      <CurrencyTabs current={corridor.code} />
      <div className="mt-10 mb-10 flex flex-wrap items-end justify-between gap-6">
        <div>
          <h1 className={`${pageTitle} max-w-[820px]`}>US dollar to {corridor.currencyName}</h1>
          <p className={`${lead} mt-5`}>What lands after fees. Your dollars are USDC, one for one.</p>
        </div>
        <ShareLinks corridor={corridor} />
      </div>

      <Converter
        corridor={corridor}
        rate={rate?.rate}
        note={rateNote(corridor, format, rate, error)}
        format={format}
      />

      <div className="mt-8 flex flex-wrap items-start justify-between gap-6">
        {rate && <RateFacts rate={rate} corridor={corridor} format={format} />}
        {!notPublished && (
          <button type="button" onClick={() => refetch()} className={`${pill.secondary} h-10 px-4 text-sm`}>
            Refresh rate
          </button>
        )}
      </div>

      {!notPublished && (
        <div className="mt-20 space-y-24">
          <RateChart corridor={corridor} format={format} />
          <ProviderTable corridor={corridor} format={format} />
        </div>
      )}
      {rate && (
        <div className="mt-24">
          <ApiPanel rate={rate} corridor={corridor} />
        </div>
      )}

      <p className="mt-12 max-w-[720px] text-[13px] leading-[1.6] text-ink-soft">
        Rates are quotes from licensed providers, refreshed every 10 seconds. Amounts here are estimates; the
        final amount is fixed when you ask for a quote. Not financial advice.
      </p>
    </div>
  );
}
