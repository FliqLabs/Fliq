"use client";

import { useState } from "react";
import { pill } from "../landing/styles";

const dailyLimit = 150_000;
const paymentLimit = 50_000;
const slider = { min: 5_000, max: 100_000, step: 5_000 };

const naira = (amount: number) => `₦${amount.toLocaleString("en")}`;

function decide(amount: number, spent: number) {
  if (amount > paymentLimit) return `Refused. That is over ${naira(paymentLimit)} per payment.`;
  if (spent === dailyLimit) return `Refused. Today's ${naira(dailyLimit)} is used up.`;
  if (spent + amount > dailyLimit) return `Refused. Only ${naira(dailyLimit - spent)} is left today.`;
  return null;
}

export function LimitTester() {
  const [amount, setAmount] = useState(30_000);
  const [spent, setSpent] = useState(0);
  const [answer, setAnswer] = useState("Pick an amount and ask.");

  const ask = () => {
    const refusal = decide(amount, spent);
    if (!refusal) setSpent(spent + amount);
    setAnswer(refusal ?? `Allowed. ${naira(amount)} is inside the limits.`);
  };
  const startAgain = () => {
    setSpent(0);
    setAnswer("New day. Nothing spent yet.");
  };

  return (
    <section
      aria-label="Try the limits"
      className="grid overflow-clip rounded-[32px] sm:rounded-[44px] lg:grid-cols-[1.35fr_1fr]"
    >
      <div className="flex flex-col bg-accent p-6 text-white sm:p-10">
        <label htmlFor="agent-amount" className="text-[17px] tracking-[-0.01em]">
          Your agent asks to pay
        </label>
        <output
          htmlFor="agent-amount"
          className="mt-3 text-[clamp(56px,9vw,124px)] leading-none font-medium tracking-[-0.065em] tabular-nums"
        >
          {naira(amount)}
        </output>
        <input
          id="agent-amount"
          type="range"
          {...slider}
          value={amount}
          aria-valuetext={naira(amount)}
          onChange={(event) => setAmount(Number(event.target.value))}
          className="mt-10 h-1.5 w-full cursor-pointer appearance-none rounded-full bg-white/25 focus-visible:outline-2 focus-visible:outline-offset-[18px] focus-visible:outline-white [&::-moz-range-thumb]:size-8 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-white [&::-webkit-slider-thumb]:size-8 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white"
        />
        <div className="mt-10 flex flex-wrap items-center gap-x-5 gap-y-4">
          <button type="button" onClick={ask} className={`${pill.light} h-12 px-6 text-[15px]`}>
            Ask to pay
          </button>
          <p role="status" className="text-[17px] tracking-[-0.01em]">
            {answer}
          </p>
        </div>
      </div>
      <div className="flex flex-col justify-between gap-10 bg-[#d2c4ff] p-6 sm:p-10">
        <div>
          <p className="text-[17px] tracking-[-0.01em]">Spent today</p>
          <p className="mt-2 text-[44px] leading-none font-medium tracking-[-0.055em] tabular-nums">
            {naira(spent)}
          </p>
          <div
            role="meter"
            aria-label="Spent today"
            aria-valuemin={0}
            aria-valuemax={dailyLimit}
            aria-valuenow={spent}
            aria-valuetext={`${naira(spent)} of ${naira(dailyLimit)}`}
            className="mt-6 h-4 overflow-hidden rounded-full bg-white/60"
          >
            <div
              className="h-full rounded-full bg-ink transition-[width] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
              style={{ width: `${(spent / dailyLimit) * 100}%` }}
            />
          </div>
          <button
            type="button"
            onClick={startAgain}
            className="mt-4 text-[15px] underline decoration-ink/30 underline-offset-4 hover:decoration-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
          >
            Start a new day
          </button>
        </div>
        <dl className="text-[15px]">
          <div className="flex justify-between border-t border-ink/15 py-3.5">
            <dt>Daily limit</dt>
            <dd className="font-medium tabular-nums">{naira(dailyLimit)}</dd>
          </div>
          <div className="flex justify-between border-t border-ink/15 pt-3.5">
            <dt>Per payment</dt>
            <dd className="font-medium tabular-nums">{naira(paymentLimit)}</dd>
          </div>
        </dl>
      </div>
    </section>
  );
}
