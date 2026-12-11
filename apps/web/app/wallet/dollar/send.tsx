"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Icon } from "../../components/app/icons";
import { Avatar, Notice } from "../../components/app/ui";
import { dollarApi, type SendDraft, type SendTo } from "../../lib/dollar-api";
import { dollarMode } from "../../lib/dollar-flag";
import { dollars } from "../../lib/dollar-words";
import { formatMoney } from "../../lib/money";
import { approveWithPasskey } from "../../lib/passkey-stamp";
import { dollarKeys, useDollarBalance, useSavedBanks } from "./queries";

type Mode = "person" | "bank";
type Target = { to: SendTo; name: string };

function PersonPicker({ onPick }: { onPick: (target: Target) => void }) {
  const [query, setQuery] = useState("");
  const typed = query.trim();
  const people = useQuery({
    queryKey: ["dollar", "people", typed],
    queryFn: () => dollarApi.findPeople(typed),
    enabled: typed.length >= 2,
  });
  return (
    <div className="stack">
      <div className="field">
        <label htmlFor="send-person">Name, @handle or email</label>
        <input
          className="inp"
          id="send-person"
          autoComplete="off"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <div className="rows">
        {people.data?.map((person) => (
          <button
            key={person.handle}
            type="button"
            className="row"
            onClick={() =>
              onPick({ to: { person: person.handle }, name: person.display_name ?? `@${person.handle}` })
            }
          >
            <Avatar name={person.handle} photo={person.photo_url} size="sm" />
            <div className="t">
              <b>{person.display_name ?? `@${person.handle}`}</b>
              <span className="muted">@{person.handle}</span>
            </div>
          </button>
        ))}
        {people.data?.length === 0 && <div className="empty">No one on fliq by that name yet.</div>}
      </div>
    </div>
  );
}

function BankPicker({ onPick }: { onPick: (target: Target) => void }) {
  const banks = useSavedBanks();
  return (
    <div className="rows">
      {banks.data?.map((bank) => (
        <button
          key={bank.recipient_id}
          type="button"
          className="row"
          onClick={() =>
            onPick({
              to: { recipient_id: bank.recipient_id },
              name: `${bank.account_name}, ${bank.bank_name}`,
            })
          }
        >
          <Avatar name={bank.account_name} size="sm" />
          <div className="t">
            <b>{bank.account_name}</b>
            <span className="muted">
              {bank.bank_name} •••• {bank.account_last4}
            </span>
          </div>
        </button>
      ))}
      <Link className="row" href="/wallet/recipients?add=1">
        <Icon name="plus" size={18} />
        <div className="t">
          <b>New bank account</b>
        </div>
      </Link>
    </div>
  );
}

function Review({ draft, onDone }: { draft: SendDraft; onDone: () => void }) {
  const queryClient = useQueryClient();
  const approve = useMutation({
    mutationFn: async () => {
      const stamp = dollarMode === "mock" ? "{}" : await approveWithPasskey(draft.approval);
      return dollarApi.approveSend(draft.send_id, stamp);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: dollarKeys.balance });
      await queryClient.invalidateQueries({ queryKey: dollarKeys.activity });
      onDone();
    },
  });
  const local =
    draft.receive.currency === "USD"
      ? dollars(draft.receive.amount)
      : formatMoney(draft.receive.amount, draft.receive.currency);
  return (
    <div className="stack">
      <dl className="kv" style={{ margin: 0 }}>
        <div>
          <dt>To</dt>
          <dd>{draft.to_name}</dd>
        </div>
        <div>
          <dt>You send</dt>
          <dd className="num">{dollars(draft.usd)}</dd>
        </div>
        <div>
          <dt>Fee</dt>
          <dd className="num">{Number(draft.fee_usd) > 0 ? dollars(draft.fee_usd) : "Free"}</dd>
        </div>
        <div>
          <dt>They get</dt>
          <dd className="num">
            <b>{local}</b>
          </dd>
        </div>
      </dl>
      {approve.isError && <Notice tone="bad">{approve.error.message}</Notice>}
      <button
        type="button"
        className="btn ink lg block"
        disabled={approve.isPending}
        onClick={() => approve.mutate()}
      >
        <Icon name="finger" size={18} />
        Confirm with Face ID
      </button>
    </div>
  );
}

export function DollarSend({ start }: { start: Mode | null }) {
  const balance = useDollarBalance();
  const [mode, setMode] = useState<Mode | null>(start);
  const [target, setTarget] = useState<Target | null>(null);
  const [usd, setUsd] = useState("");
  const [sent, setSent] = useState(false);
  const amount = Number(usd || 0);
  const available = balance.data ? Number(balance.data.usd) : null;
  const tooMuch = available != null && amount > available;
  const draft = useMutation({ mutationFn: () => dollarApi.draftSend(target!.to, amount.toFixed(2)) });

  const title = mode === "bank" ? "Cash out" : "Send";

  if (sent) {
    return (
      <div className="page">
        <section className="card pad stack" style={{ alignItems: "flex-start" }}>
          <Icon name="check" size={28} />
          <h1 style={{ margin: 0 }}>Sent to {target?.name}</h1>
          <p className="muted" style={{ margin: 0 }}>
            {mode === "bank"
              ? "The bank usually shows it in under a minute."
              : "It's already in their balance."}
          </p>
          <Link className="btn ink lg" href="/wallet">
            Done
          </Link>
        </section>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="head">
        <div>
          <h1>{title}</h1>
          {available != null && <p className="num">You have {dollars(available)}</p>}
        </div>
      </div>
      <section className="card pad stack">
        {!mode && (
          <div className="stack">
            <button type="button" className="btn line lg block" onClick={() => setMode("person")}>
              <Icon name="user" size={18} />
              To someone on fliq
            </button>
            <button type="button" className="btn line lg block" onClick={() => setMode("bank")}>
              <Icon name="bank" size={18} />
              To a bank account
            </button>
          </div>
        )}
        {mode &&
          !target &&
          (mode === "person" ? <PersonPicker onPick={setTarget} /> : <BankPicker onPick={setTarget} />)}
        {target && !draft.data && (
          <div className="stack">
            <p style={{ margin: 0 }}>
              To <b>{target.name}</b>{" "}
              <button type="button" className="link" onClick={() => setTarget(null)}>
                Change
              </button>
            </p>
            <div className="field">
              <label htmlFor="send-usd">Amount in dollars</label>
              <input
                className="inp num"
                id="send-usd"
                inputMode="decimal"
                autoComplete="off"
                placeholder="0.00"
                value={usd}
                onChange={(event) =>
                  setUsd(
                    event.target.value
                      .replace(/[^\d.]/g, "")
                      .replace(/(\..*)\./g, "$1")
                      .slice(0, 10),
                  )
                }
              />
            </div>
            {tooMuch && <Notice tone="warn">That&apos;s more than you have.</Notice>}
            {draft.isError && <Notice tone="bad">{draft.error.message}</Notice>}
            <button
              type="button"
              className="btn ink lg block"
              disabled={amount <= 0 || tooMuch || draft.isPending}
              onClick={() => draft.mutate()}
            >
              Review
            </button>
          </div>
        )}
        {draft.data && <Review draft={draft.data} onDone={() => setSent(true)} />}
      </section>
    </div>
  );
}
