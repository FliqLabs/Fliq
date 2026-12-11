"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Icon } from "../../components/app/icons";
import { Notice, useCopy } from "../../components/app/ui";
import { dollarApi, type BankTopUp } from "../../lib/dollar-api";
import { dollars } from "../../lib/dollar-words";
import { formatMoney } from "../../lib/money";
import { useDollarBalance } from "./queries";

// CBN tier 1 allows ₦50,000 per deposit; higher tiers come with fuller KYC.
const MAX_NAIRA = 50_000;

function BankDetails({ topUp }: { topUp: BankTopUp }) {
  const copy = useCopy();
  const payBy = new Date(topUp.pay_by).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return (
    <section className="card pad stack">
      <p style={{ margin: 0 }}>
        Send exactly <b className="num">{formatMoney(topUp.naira, "NGN")}</b> from your bank app by {payBy}.
        About <b className="num">{dollars(topUp.usd)}</b> lands in your balance.
      </p>
      <dl className="kv" style={{ margin: 0 }}>
        <div>
          <dt>Bank</dt>
          <dd>{topUp.bank_name}</dd>
        </div>
        <div>
          <dt>Account number</dt>
          <dd>
            <button
              type="button"
              className="link num"
              onClick={() => copy(topUp.account_number, "Account number copied")}
            >
              {topUp.account_number} <Icon name="copy" size={14} />
            </button>
          </dd>
        </div>
        <div>
          <dt>Account name</dt>
          <dd>{topUp.account_name}</dd>
        </div>
      </dl>
      <Notice>Pay from an account in your own name. We add it as soon as your bank sends it.</Notice>
      <Link className="btn line lg block" href="/wallet">
        Done
      </Link>
    </section>
  );
}

export function DollarAdd() {
  const balance = useDollarBalance();
  const [naira, setNaira] = useState("");
  const amount = Number(naira || 0);
  const rate = balance.data?.home?.currency === "NGN" ? Number(balance.data.home.rate) : null;
  const tooMuch = amount > MAX_NAIRA;
  const topUp = useMutation({ mutationFn: () => dollarApi.bankTopUp(String(amount)) });

  return (
    <div className="page">
      <div className="head">
        <div>
          <h1>Add money</h1>
          <p>Pay by bank transfer. It arrives as dollars.</p>
        </div>
      </div>
      {topUp.data ? (
        <BankDetails topUp={topUp.data} />
      ) : (
        <section className="card pad stack">
          <div className="field">
            <label htmlFor="add-naira">How much, in naira</label>
            <input
              className="inp num"
              id="add-naira"
              inputMode="numeric"
              autoComplete="off"
              placeholder="20,000"
              value={naira}
              onChange={(event) => setNaira(event.target.value.replace(/\D/g, "").slice(0, 7))}
            />
          </div>
          <p className="muted num" style={{ margin: 0 }}>
            {tooMuch
              ? `Up to ${formatMoney(MAX_NAIRA, "NGN")} at a time for now.`
              : amount > 0 && rate
                ? `You get about ${dollars(amount / rate)}`
                : " "}
          </p>
          {topUp.isError && <Notice tone="bad">{topUp.error.message}</Notice>}
          <button
            type="button"
            className="btn ink lg block"
            disabled={amount <= 0 || tooMuch || topUp.isPending}
            onClick={() => topUp.mutate()}
          >
            Get bank details
          </button>
        </section>
      )}
    </div>
  );
}
