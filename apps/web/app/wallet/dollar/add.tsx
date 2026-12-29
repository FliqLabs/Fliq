"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Icon } from "../../components/app/icons";
import { Notice, useCopy } from "../../components/app/ui";
import { dollarApi, type BankTopUp, type TopUpIdentity } from "../../lib/dollar-api";
import { dollars } from "../../lib/dollar-words";
import { ApiError } from "../../lib/fliq-api";
import { formatMoney } from "../../lib/money";
import { AskToPay } from "./ask";
import { FromWallet } from "./from-wallet";
import { DollarWalletGate } from "./gate";
import { dollarKeys, useDollarBalance } from "./queries";
import { useNow } from "./use-now";

// The API takes ₦2,000 to ₦5,000,000 per top-up (POST /topups/bank).
const MIN_NAIRA = 2_000;
const MAX_NAIRA = 5_000_000;
const QUICK = [10_000, 50_000, 200_000, 1_000_000];
const OPEN = new Set(["created", "paid_in", "refunding", undefined]);

// The exact figure, kobo included: a transfer short by even a few kobo is sent back.
const exactNaira = (value: string) =>
  `₦${Number(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function BankDetails({ first }: { first: BankTopUp }) {
  const copy = useCopy();
  const queryClient = useQueryClient();
  const [sent, setSent] = useState(false);
  const watched = useQuery({
    queryKey: ["dollar", "topup", first.topup_id],
    queryFn: () => dollarApi.topUp(first.topup_id),
    initialData: first,
    refetchInterval: (query) => (OPEN.has(query.state.data?.state) ? 5_000 : false),
  });
  const topUp = watched.data;
  const state = topUp.state;
  const landed = state === "delivered";
  const received = state === "paid_in";
  const checking = received && topUp.hold === "review";
  const wrongPayer = topUp.refund_reason === "payer_mismatch" || topUp.refund_reason === "payer_unverified";
  const returned = state === "refunding" || state === "refunded";
  const now = useNow(!landed && !received && !returned);
  const closed = state === "expired" || state === "failed" || (state === "created" && now >= Date.parse(topUp.pay_by));

  useEffect(() => {
    if (landed) {
      void queryClient.invalidateQueries({ queryKey: dollarKeys.balance });
      void queryClient.invalidateQueries({ queryKey: dollarKeys.activity });
    }
  }, [landed, queryClient]);

  if (landed || received || returned || closed) {
    const [title, detail] = landed
      ? ["Added to your balance", `${dollars(topUp.usd)} is ready to spend.`]
      : received
        ? checking
          ? [
              "We're checking your payment",
              "Your naira arrived. Our banking partner is checking this payment before the dollars are sent. It can take a few minutes, and sometimes a few days. It will arrive in your balance or go back to the bank account you paid from. Don't pay again.",
            ]
          : [
              "Your naira arrived",
              "Most deposits are in your balance within 2 minutes of your transfer. You can leave this screen.",
            ]
        : returned
          ? [
              "Sent back to your bank",
              wrongPayer
                ? "It came from a bank account that is not in your name, so the naira goes back to it. Pay from an account in your own name, the one on your ID."
                : "It didn't go through, so the naira goes back to the account it came from.",
            ]
          : [
              "This account has closed",
              "Don't send money to it. Start again for a new account. If you already sent money, keep your bank receipt and contact support.",
            ];
    return (
      <section className="card pad stack" style={{ alignItems: "flex-start" }}>
        <Icon name={landed ? "check" : received ? "clock" : "info"} size={28} />
        <h2 style={{ margin: 0 }}>{title}</h2>
        <p className="muted" style={{ margin: 0 }}>
          {detail}
        </p>
        <Link className="btn ink lg block" href="/wallet">
          {landed ? "Done" : "Back to Home"}
        </Link>
      </section>
    );
  }

  const left = Math.max(0, Date.parse(topUp.pay_by) - now);
  const minutes = Math.floor(left / 60_000);
  const seconds = Math.floor((left % 60_000) / 1000);
  return (
    <section className="card pad stack">
      <p style={{ margin: 0 }}>
        Send exactly <b className="num">{exactNaira(topUp.naira)}</b> from your bank app. You get{" "}
        <b className="num">{dollars(topUp.usd)}</b>.
      </p>
      <dl className="kv" style={{ margin: 0 }}>
        <div>
          <dt>Amount</dt>
          <dd>
            <button type="button" className="link num" onClick={() => copy(topUp.naira, "Amount copied")}>
              {exactNaira(topUp.naira)} <Icon name="copy" size={14} />
            </button>
          </dd>
        </div>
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
        <div>
          <dt>Closes in</dt>
          <dd className="num">
            {minutes}:{String(seconds).padStart(2, "0")}
          </dd>
        </div>
      </dl>
      <Notice>
        Pay from an account in your own name. Money from an account in another name goes back to it, and nothing is
        added.
      </Notice>
      {sent ? (
        <>
          <Notice tone="good" icon="spin">
            Waiting for your bank. Your balance updates the moment it lands.
          </Notice>
          <Link className="btn line lg block" href="/wallet">
            Back to Home
          </Link>
        </>
      ) : (
        <button type="button" className="btn ink lg block" onClick={() => setSent(true)}>
          I&apos;ve sent it
        </button>
      )}
    </section>
  );
}

const adultBy = () => {
  const day = new Date();
  day.setFullYear(day.getFullYear() - 18);
  return day.toISOString().slice(0, 10);
};

function Identity({ busy, onDone }: { busy: boolean; onDone: (identity: TopUpIdentity) => void }) {
  const [first, setFirst] = useState("");
  const [last, setLast] = useState("");
  const [birth, setBirth] = useState("");
  const [kind, setKind] = useState<"bvn" | "nin">("bvn");
  const [number, setNumber] = useState("");
  const ready = first.trim() && last.trim() && birth && birth <= adultBy() && number.length === 11;
  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        onDone({ full_name: `${first.trim()} ${last.trim()}`, birth_date: birth, [kind]: number });
      }}
    >
      <p className="muted" style={{ margin: 0 }}>
        Once only: your name as your bank has it, your date of birth and your BVN or NIN. The bank partner asks for
        them to take naira. We keep them encrypted.
      </p>
      <div className="grid2">
        <div className="field">
          <label htmlFor="kyc-first">First name</label>
          <input className="inp" id="kyc-first" autoComplete="given-name" value={first} onChange={(event) => setFirst(event.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="kyc-last">Last name</label>
          <input className="inp" id="kyc-last" autoComplete="family-name" value={last} onChange={(event) => setLast(event.target.value)} />
        </div>
      </div>
      <div className="field">
        <label htmlFor="kyc-birth">Date of birth</label>
        <input className="inp" id="kyc-birth" type="date" max={adultBy()} autoComplete="bday" value={birth} onChange={(event) => setBirth(event.target.value)} />
      </div>
      <div className="quick">
        {(["bvn", "nin"] as const).map((option) => (
          <button
            key={option}
            type="button"
            className={`btn line sm ${kind === option ? "on" : ""}`}
            onClick={() => setKind(option)}
          >
            {option.toUpperCase()}
          </button>
        ))}
      </div>
      <div className="field">
        <label htmlFor="kyc-number">{kind.toUpperCase()}</label>
        <input
          className="inp num"
          id="kyc-number"
          inputMode="numeric"
          autoComplete="off"
          placeholder="11 digits"
          value={number}
          onChange={(event) => setNumber(event.target.value.replace(/\D/g, "").slice(0, 11))}
        />
        <span className="hint">
          {kind === "bvn"
            ? "11 digits, the same number every Nigerian bank has for you."
            : "11 digits. On your NIN slip, or dial *346#."}
        </span>
      </div>
      <button type="submit" className="btn ink lg block" disabled={!ready || busy}>
        Get bank details
      </button>
    </form>
  );
}

type Way = "bank" | "ask" | "outside";
const TITLES: Record<Way, string> = {
  bank: "Add money",
  ask: "Ask someone to pay me",
  outside: "From a crypto wallet",
};

function Choices({ rate, onPick }: { rate: number | null; onPick: (way: Way) => void }) {
  return (
    <section className="card">
      <div className="rows">
        <button type="button" className="row" onClick={() => onPick("bank")}>
          <Icon name="bank" size={20} />
          <div className="t">
            <b>From my bank</b>
            <span className="muted">Transfer naira from any Nigerian bank. Most people use this.</span>
          </div>
          {rate && (
            <div className="r num" style={{ textAlign: "right" }}>
              <b>{formatMoney(rate, "NGN")}</b>
              <div className="muted" style={{ fontSize: 12 }}>
                per $1
              </div>
            </div>
          )}
          <Icon name="chevR" size={16} />
        </button>
        <button type="button" className="row" onClick={() => onPick("ask")}>
          <Icon name="share" size={20} />
          <div className="t">
            <b>Ask someone to pay me</b>
            <span className="muted">Share a link. They pay from fliq or a crypto wallet.</span>
          </div>
          <Icon name="chevR" size={16} />
        </button>
        <button type="button" className="row" onClick={() => onPick("outside")}>
          <Icon name="globe" size={20} />
          <div className="t">
            <b>From a crypto wallet</b>
            <span className="muted">For people who already use crypto.</span>
          </div>
          <Icon name="chevR" size={16} />
        </button>
      </div>
    </section>
  );
}

export function DollarAdd() {
  return (
    <DollarWalletGate>
      <AddScreen />
    </DollarWalletGate>
  );
}

function AddScreen() {
  const balance = useDollarBalance();
  const [way, setWay] = useState<Way | null>(null);
  const [naira, setNaira] = useState("");
  const [needsIdentity, setNeedsIdentity] = useState(false);
  const amount = Number(naira || 0);
  const rate = balance.data?.home?.currency === "NGN" ? Number(balance.data.home.rate) : null;
  const tooMuch = amount > MAX_NAIRA;
  const tooLittle = amount > 0 && amount < MIN_NAIRA;
  const topUp = useMutation({
    mutationFn: (identity?: TopUpIdentity) => dollarApi.bankTopUp(String(amount), identity),
    onError: (error) => {
      if (error instanceof ApiError && error.code === "kyc_required") setNeedsIdentity(true);
    },
  });
  const askedForIdentity = topUp.error instanceof ApiError && topUp.error.code === "kyc_required";

  return (
    <div className="page">
      <div className="head">
        <div>
          <h1>{way ? TITLES[way] : "Add money"}</h1>
          <p>It shows up in your balance as dollars.</p>
        </div>
        {(way === "ask" || way === "outside") && (
          <button type="button" className="btn ghost sm" onClick={() => setWay(null)}>
            <Icon name="arrowL" size={16} />
            Back
          </button>
        )}
      </div>
      {!way ? (
        <Choices rate={rate} onPick={setWay} />
      ) : way === "ask" ? (
        <AskToPay />
      ) : way === "outside" ? (
        <FromWallet />
      ) : topUp.data ? (
        <BankDetails first={topUp.data} />
      ) : needsIdentity ? (
        <section className="card pad stack">
          {topUp.isError && !askedForIdentity && <Notice tone="bad">{topUp.error.message}</Notice>}
          <Identity busy={topUp.isPending} onDone={(identity) => topUp.mutate(identity)} />
          <button type="button" className="btn ghost block" onClick={() => setNeedsIdentity(false)}>
            Back
          </button>
        </section>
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
              onChange={(event) => setNaira(event.target.value.replace(/\D/g, "").replace(/^0+/, "").slice(0, 8))}
            />
          </div>
          <div className="quick">
            {QUICK.map((quick) => (
              <button key={quick} type="button" className="btn line sm" onClick={() => setNaira(String(quick))}>
                {formatMoney(quick, "NGN")}
              </button>
            ))}
          </div>
          <p className="muted num" style={{ margin: 0 }}>
            {tooMuch
              ? `Up to ${formatMoney(MAX_NAIRA, "NGN")} at a time.`
              : tooLittle
                ? `At least ${formatMoney(MIN_NAIRA, "NGN")}.`
                : amount > 0 && rate
                  ? `You get about ${dollars(amount / rate)}`
                  : " "}
          </p>
          {topUp.isError && !askedForIdentity && <Notice tone="bad">{topUp.error.message}</Notice>}
          <button
            type="button"
            className="btn ink lg block"
            disabled={amount < MIN_NAIRA || tooMuch || topUp.isPending}
            onClick={() => topUp.mutate(undefined)}
          >
            Get bank details
          </button>
        </section>
      )}
    </div>
  );
}
