"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Icon } from "../../components/app/icons";
import { Avatar, Notice } from "../../components/app/ui";
import { dollarApi, handleOf, type SendDraft, type SendTo } from "../../lib/dollar-api";
import { dollarMode } from "../../lib/dollar-flag";
import { dollars } from "../../lib/dollar-words";
import { formatMoney } from "../../lib/money";
import { sendDraft } from "../../lib/dollar-send";
import { approveWithPasskey } from "../../lib/passkey-stamp";
import { DollarWalletGate } from "./gate";
import { subtitle, threadHref, usePeople } from "./people";
import { dollarKeys, useDollarBalance, useSavedBanks } from "./queries";

type Mode = "person" | "bank" | "me";
type Target = { to: SendTo; name: string };
export type Drafted = { draft: SendDraft; at: number };
export type Sent = "done" | "sending";

// Drafts the send and notes when, so an old draft is renewed before the passkey stamps it.
export async function draftNow(to: SendTo, usd: string): Promise<Drafted> {
  const draft = await dollarApi.draftSend(to, usd);
  return { draft, at: Date.now() };
}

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
        <label htmlFor="send-person">Name, @username or phone</label>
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
              onPick({ to: { person: person.handle }, name: person.display_name ?? "@" + person.handle })
            }
          >
            <Avatar name={person.handle} photo={person.photo_url} size="sm" />
            <div className="t">
              <b>{person.display_name ?? "@" + person.handle}</b>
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

export function Review({ drafted, onDone }: { drafted: Drafted; onDone: (sent: Sent) => void }) {
  const { draft } = drafted;
  const queryClient = useQueryClient();
  const approve = useMutation({
    mutationFn: () =>
      sendDraft(draft, drafted.at, {
        api: dollarApi,
        stamp: (approval) => (dollarMode === "mock" ? Promise.resolve("{}") : approveWithPasskey(approval)),
      }),
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: dollarKeys.balance }),
        queryClient.invalidateQueries({ queryKey: dollarKeys.activity }),
        queryClient.invalidateQueries({ queryKey: dollarKeys.recent }),
      ]),
    onSuccess: (sent) => onDone(sent),
  });
  const { amount, currency } = draft.receive;
  const local = currency === "NGN" || currency === "KES" ? formatMoney(amount, currency) : dollars(amount);
  const toBank = currency === "NGN" || currency === "KES";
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
        <div>
          <dt>Arrives</dt>
          <dd>{toBank ? "Usually under a minute" : "Right away"}</dd>
        </div>
      </dl>
      {/* A bank send's fee is the payout partner's, which Plus does not cover, so the hint is for people only. */}
      {Number(draft.fee_usd) > 0 && !toBank && (
        <span className="hint">
          Your free sends are used up.{" "}
          <Link className="link" href="/wallet/plan">
            fliq Plus
          </Link>{" "}
          covers your sends.
        </span>
      )}
      {approve.isError && <Notice tone="bad">{approve.error.message}</Notice>}
      <button
        type="button"
        className="btn ink lg block"
        disabled={approve.isPending}
        onClick={() => approve.mutate()}
      >
        <Icon name="finger" size={18} />
        {approve.isPending ? "Sending" : "Confirm and send"}
      </button>
    </div>
  );
}

function Start({ onPick, onMode }: { onPick: (target: Target) => void; onMode: (mode: Mode) => void }) {
  const { people } = usePeople();
  const before = people?.slice(0, 5) ?? [];
  return (
    <div className="stack">
      <PersonPicker onPick={onPick} />
      {before.length > 0 && (
        <div className="stack" style={{ gap: 6 }}>
          <span className="flabel">Sent to before</span>
          <div className="rows" style={{ padding: 0 }}>
            {before.map((person) => (
              <Link key={person.key} className="row" href={threadHref(person)}>
                <Avatar name={person.name} size="sm" />
                <div className="t">
                  <b>{person.name}</b>
                  <span className="muted">{subtitle(person)}</span>
                </div>
                <Icon name="chevR" size={16} />
              </Link>
            ))}
          </div>
        </div>
      )}
      <div className="tiles">
        <button type="button" className="tile" onClick={() => onMode("bank")}>
          <Icon name="bank" size={20} />
          <div>
            <b>To a bank account</b>
            <span>Pay anyone&apos;s bank in naira</span>
          </div>
        </button>
        <button type="button" className="tile" onClick={() => onMode("me")}>
          <Icon name="down" size={20} />
          <div>
            <b>Cash out to me</b>
            <span>To my own bank</span>
          </div>
        </button>
      </div>
    </div>
  );
}

// /wallet/send?to=<recipient_id> or ?person=<fliq name>, as the recipients page links them.
export function DollarSendFromLink() {
  const params = useSearchParams();
  const banks = useSavedBanks();
  const recipientId = params.get("to");
  const person = params.get("person");
  const handle = person ? handleOf(person.replace(/^@/, "")) : null;
  const found = useQuery({
    queryKey: ["dollar", "person", handle],
    queryFn: () => dollarApi.lookupPerson(handle!),
    enabled: Boolean(handle),
  });
  const bank = recipientId ? banks.data?.find((item) => item.recipient_id === recipientId) : undefined;
  const preset: Target | null = handle
    ? { to: { person: handle }, name: found.data?.display_name || "@" + handle }
    : bank
      ? { to: { recipient_id: bank.recipient_id }, name: `${bank.account_name}, ${bank.bank_name}` }
      : null;
  // Waits only when the link names someone, so the picker never flashes first.
  if ((recipientId && banks.isPending) || (handle && found.isPending)) return null;
  return <DollarSend start={null} preset={preset} />;
}

export function DollarSend({ start, preset = null }: { start: Mode | null; preset?: Target | null }) {
  return (
    <DollarWalletGate>
      <SendScreen start={start} preset={preset} />
    </DollarWalletGate>
  );
}

function SendScreen({ start, preset }: { start: Mode | null; preset: Target | null }) {
  const balance = useDollarBalance();
  const [mode, setMode] = useState<Mode | null>(start);
  const [target, setTarget] = useState<Target | null>(preset);
  const [usd, setUsd] = useState("");
  const [sent, setSent] = useState<Sent | null>(null);
  const amount = Number(usd || 0);
  const available = balance.data ? Number(balance.data.usd) : null;
  const tooMuch = available != null && amount > available;
  const draft = useMutation({ mutationFn: () => draftNow(target!.to, amount.toFixed(2)) });

  const title =
    mode === "me" ? "Cash out to my bank" : mode === "bank" ? "Send to a bank account" : "Send money";

  if (sent) {
    return (
      <div className="page">
        <section className="card pad stack" style={{ alignItems: "flex-start" }}>
          <Icon name="check" size={28} />
          <h1 style={{ margin: 0 }}>
            {sent === "done" ? "Sent to" : "On its way to"} {target?.name}
          </h1>
          <p className="muted" style={{ margin: 0 }}>
            {sent === "sending"
              ? "It shows in Activity the moment it lands."
              : "recipient_id" in (target?.to ?? {})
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
        {!mode && !target && <Start onPick={setTarget} onMode={setMode} />}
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
        {draft.data && <Review drafted={draft.data} onDone={setSent} />}
      </section>
    </div>
  );
}
