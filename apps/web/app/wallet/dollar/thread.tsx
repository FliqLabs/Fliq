"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Icon } from "../../components/app/icons";
import { Avatar, Notice } from "../../components/app/ui";
import { dollarApi, type SendTo } from "../../lib/dollar-api";
import { dollars } from "../../lib/dollar-words";
import { againAmount, bubbleStatus, quickAmounts, thread, type Counterpart } from "../../lib/dollar-threads";
import { DollarWalletGate } from "./gate";
import { subtitle, usePeople } from "./people";
import { useDollarActivity, useDollarBalance, useSavedBanks } from "./queries";
import { draftNow, Review } from "./send";

const day = (at: string) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const time = (at: string) => new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

function useSendTo(counterpart: Counterpart | undefined): SendTo | null {
  const banks = useSavedBanks();
  if (!counterpart) return null;
  if (counterpart.kind === "person") return { person: counterpart.handle ?? counterpart.name };
  const bank = banks.data?.find(
    (item) =>
      item.account_name === counterpart.name &&
      (!counterpart.bank || !item.bank || item.bank.code === counterpart.bank || item.bank_name === counterpart.bank),
  );
  return bank ? { recipient_id: bank.recipient_id } : null;
}

function History({ who }: { who: string }) {
  const activity = useDollarActivity();
  const bubbles = activity.data ? thread(activity.data, who) : [];
  return (
    <div className="thread">
      {bubbles.map((bubble, index) => {
        const newDay = index === 0 || day(bubbles[index - 1].at) !== day(bubble.at);
        const status = bubbleStatus(bubble);
        return (
          <div key={bubble.id} className="stack" style={{ gap: 12 }}>
            {newDay && <span className="day">{day(bubble.at)}</span>}
            <div
              className={`bubble ${bubble.mine ? "mine" : ""} ${status === "Didn't go through" ? "off" : ""}`}
            >
              <b>{bubble.mine ? dollars(bubble.usd) : `+${dollars(bubble.usd)}`}</b>
              <small>
                {time(bubble.at)} · {status}
                {status === "Delivered" && <Icon name="check" size={12} />}
              </small>
            </div>
          </div>
        );
      })}
      {activity.data && bubbles.length === 0 && <div className="empty">No payments yet.</div>}
    </div>
  );
}

function Composer({ counterpart }: { counterpart: Counterpart }) {
  const activity = useDollarActivity();
  const balance = useDollarBalance();
  const to = useSendTo(counterpart);
  const again = activity.data ? againAmount(thread(activity.data, counterpart.key)) : null;
  const [usd, setUsd] = useState("");
  const [sent, setSent] = useState(false);
  const amount = Number(usd || 0);
  const available = balance.data ? Number(balance.data.usd) : null;
  const tooMuch = available != null && amount > available;
  const draft = useMutation({ mutationFn: () => draftNow(to!, amount.toFixed(2)) });

  if (draft.data && !sent) {
    return (
      <div className="composer">
        <Review
          drafted={draft.data}
          onDone={() => {
            setSent(true);
            setUsd("");
          }}
        />
        <button type="button" className="btn ghost block" onClick={() => draft.reset()}>
          Cancel
        </button>
      </div>
    );
  }

  return (
    <div className="composer">
      {sent && <Notice tone="good">Sent to {counterpart.name}.</Notice>}
      <div className="quick">
        {quickAmounts(again).map((quick) => (
          <button
            key={quick.usd}
            type="button"
            className={`btn line sm ${quick.again ? "on" : ""}`}
            onClick={() => {
              setSent(false);
              draft.reset();
              setUsd(quick.usd);
            }}
          >
            {quick.again ? `${dollars(quick.usd)} again` : dollars(quick.usd).replace(".00", "")}
          </button>
        ))}
      </div>
      <div className="composer-row">
        <input
          className="inp num"
          aria-label="Amount in dollars"
          inputMode="decimal"
          autoComplete="off"
          placeholder="$0.00"
          value={usd}
          onChange={(event) => {
            setSent(false);
            setUsd(
              event.target.value
                .replace(/[^\d.]/g, "")
                .replace(/(\..*)\./g, "$1")
                .slice(0, 10),
            );
          }}
        />
        <button
          type="button"
          className="btn ink lg"
          disabled={!to || amount <= 0 || tooMuch || draft.isPending}
          onClick={() => draft.mutate()}
        >
          Send
        </button>
      </div>
      {!to && counterpart.kind === "bank" && (
        <Notice tone="warn">Save this bank account again to pay it from here.</Notice>
      )}
      {tooMuch && <Notice tone="warn">That&apos;s more than you have.</Notice>}
      {draft.isError && <Notice tone="bad">{draft.error.message}</Notice>}
    </div>
  );
}

export function DollarThread({ who }: { who: string }) {
  return (
    <DollarWalletGate>
      <ThreadScreen who={who} />
    </DollarWalletGate>
  );
}

// Someone never paid before, opened by link, is looked up by their fliq name.
function useCounterpart(who: string) {
  const { people, isError, error } = usePeople();
  const known = people?.find((person) => person.key === who);
  const handle = who.startsWith("person:") ? who.slice("person:".length) : null;
  const lookup = useQuery({
    queryKey: ["dollar", "person", handle],
    queryFn: () => dollarApi.lookupPerson(handle!),
    enabled: Boolean(people && !known && handle),
    retry: false,
  });
  const found: Counterpart | undefined = lookup.data
    ? {
        key: who,
        name: lookup.data.display_name || handle!,
        kind: "person",
        handle,
        bank: null,
        lastAt: lookup.data.member_since,
        count: 0,
      }
    : undefined;
  const missing = Boolean(people && !known && (!handle || lookup.isError));
  return { counterpart: known ?? found, missing, isError, error };
}

function ThreadScreen({ who }: { who: string }) {
  const { counterpart, missing, isError, error } = useCounterpart(who);
  return (
    <div className="page">
      <div className="head">
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <Link className="iconbtn" href="/wallet" aria-label="Back">
            <Icon name="arrowL" size={18} />
          </Link>
          {counterpart && <Avatar name={counterpart.name} />}
          <div>
            <h1>{counterpart?.name ?? " "}</h1>
            {counterpart && <p>{subtitle(counterpart)}</p>}
          </div>
        </div>
      </div>
      <section className="card">
        {isError && error && <div className="empty">{error.message}</div>}
        {missing && <div className="empty">We couldn&apos;t find this person.</div>}
        {counterpart && (
          <>
            <History who={who} />
            <Composer counterpart={counterpart} />
          </>
        )}
      </section>
    </div>
  );
}
