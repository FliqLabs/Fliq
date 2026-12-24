"use client";

import { useState } from "react";
import { Icon } from "../../components/app/icons";
import { BigMoney, Notice } from "../../components/app/ui";
import type { EarnDirection } from "../../lib/earn-api";
import { SIM_AMOUNTS, SIM_PERIODS, grow, path, percent } from "../../lib/earn-sim";
import { dollars } from "../../lib/dollar-words";
import { EarnMoveFlow } from "./move";
import { useEarn } from "./queries";

function Simulator({ apy }: { apy: number }) {
  const [step, setStep] = useState(2);
  const [months, setMonths] = useState<number>(12);
  const amount = SIM_AMOUNTS[step];
  const points = path(amount, apy, months);
  const projected = grow(amount, apy, months);
  const gain = Math.max(projected - amount, 0.000_001);
  const end = new Date();
  end.setMonth(end.getMonth() + months);
  const by = end.toLocaleDateString("en-US", { month: "short", year: "numeric" });

  return (
    <section className="card" aria-label="See it grow">
      <div className="card-h">
        <h2>See it grow</h2>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <button
            type="button"
            className="iconbtn"
            aria-label="Less"
            disabled={step === 0}
            onClick={() => setStep((value) => value - 1)}
            style={{ width: 30, height: 30, fontSize: 18 }}
          >
            −
          </button>
          <b className="num" style={{ minWidth: 72, textAlign: "center" }}>
            {dollars(amount).replace(/\.00$/, "")}
          </b>
          <button
            type="button"
            className="iconbtn"
            aria-label="More"
            disabled={step === SIM_AMOUNTS.length - 1}
            onClick={() => setStep((value) => value + 1)}
            style={{ width: 30, height: 30 }}
          >
            <Icon name="plus" size={16} />
          </button>
        </div>
      </div>
      <div className="stack" style={{ padding: "4px 20px 20px" }}>
        <div>
          <span className="muted">It could grow to</span>
          <div className="num" style={{ fontSize: 30, fontWeight: 600, letterSpacing: "-0.02em" }}>
            {dollars(projected)}
          </div>
          <span className="num" style={{ color: "var(--good)", fontWeight: 500 }}>
            +{dollars(projected - amount)} by {by}
          </span>
        </div>
        <div aria-hidden="true" style={{ display: "flex", alignItems: "flex-end", gap: 4, height: 96 }}>
          {points.map((value, index) => {
            const height = 0.18 + (0.82 * (value - amount)) / gain;
            return (
              <i
                key={index}
                style={{
                  flex: 1,
                  height: Math.max(6, 96 * height),
                  borderRadius: 3,
                  background: "var(--good)",
                  opacity: index === points.length - 1 ? 1 : 0.35 + 0.45 * height,
                }}
              />
            );
          })}
        </div>
        <div className="seg" role="group" aria-label="How long">
          {SIM_PERIODS.map((period) => (
            <button
              key={period.months}
              type="button"
              aria-pressed={period.months === months}
              onClick={() => setMonths(period.months)}
            >
              {period.label}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

export function DollarEarn() {
  const earn = useEarn();
  const [moving, setMoving] = useState<EarnDirection | null>(null);
  const data = earn.data;

  if (moving && data) return <EarnMoveFlow direction={moving} overview={data} onClose={() => setMoving(null)} />;

  const balance = data ? Number(data.balance_usd) : null;
  const earned = data ? Number(data.earned_usd) : 0;
  const best = data ? Math.max(0, ...data.products.map((product) => Number(product.apy) || 0)) : 0;
  const rate = data && balance && balance > 0 ? Number(data.apy) : best;

  return (
    <div className="page">
      <div className="head">
        <div>
          <h1>Earn</h1>
          <p>Money in Earn grows every day. Take it out anytime.</p>
        </div>
      </div>
      <div className="stack">
        {earn.isError && <Notice tone="bad">We couldn&apos;t load Earn just now. Try again in a moment.</Notice>}
        {data && !data.enabled ? (
          <section className="card pad stack" style={{ alignItems: "flex-start" }}>
            <h2 style={{ margin: 0 }}>Earn isn&apos;t open for your account yet</h2>
            <p className="muted" style={{ margin: 0 }}>
              Your dollars stay in your balance, ready to send anytime.
            </p>
          </section>
        ) : (
          <>
            <section className="card bal" aria-label="In Earn">
              <div className="bal-top">
                <div className="bal-l">In Earn</div>
                {data && <span className="chip good">{percent(rate)} a year</span>}
              </div>
              <div>
                <div className="big">
                  {balance == null ? <span className="muted">···</span> : <BigMoney value={balance} currency="USD" />}
                </div>
                <div className="muted num" style={{ marginTop: 10 }}>
                  {!data
                    ? " "
                    : balance && balance > 0
                      ? `${earned > 0 ? `+${dollars(earned)} earned. ` : ""}About ${dollars(data.per_day_usd)} a day.`
                      : `Put dollars in to earn ${percent(rate)} a year.`}
                </div>
              </div>
              <div className="acts3">
                <button type="button" className="btn ink lg" disabled={!data} onClick={() => setMoving("in")}>
                  <Icon name="plus" size={18} />
                  Put money in
                </button>
                <button
                  type="button"
                  className="btn line lg"
                  disabled={!balance || balance <= 0}
                  onClick={() => setMoving("out")}
                >
                  <Icon name="down" size={18} />
                  Take out
                </button>
              </div>
            </section>
            {data && <Simulator apy={rate} />}
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              Rates change daily, so what it grows to is an estimate, not a promise. Lending carries risk.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
