"use client";

import { useState, useSyncExternalStore, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Icon } from "../../components/app/icons";
import { Chip, Notice, useCopy } from "../../components/app/ui";
import { dollars } from "../../lib/dollar-words";
import { cleanAmount } from "../../lib/money";
import { payLink } from "../../lib/receive";
import { receiveApi } from "../../lib/receive-api";
import type { PaymentRequest } from "../../lib/wallet-api";
import { dollarKeys } from "./queries";

const MIN_USD = 1;
const MAX_NOTE = 120;
const REFRESH_MS = 8_000;
const noSubscribe = () => () => {};

function useLinkActions(request: PaymentRequest) {
  const copy = useCopy();
  const canShare = useSyncExternalStore(
    noSubscribe,
    () => typeof navigator.share === "function",
    () => false,
  );
  const link = payLink(request, window.location.origin);
  return {
    link,
    copyLink: () => void copy(link, "Link copied"),
    // Closing the share sheet rejects, and there is nothing to say about it.
    shareLink: canShare ? () => void navigator.share({ url: link }).catch(() => undefined) : null,
  };
}

function NewLink({ request, onAnother }: { request: PaymentRequest; onAnother: () => void }) {
  const { link, copyLink, shareLink } = useLinkActions(request);
  return (
    <section className="card pad stack">
      <h2 style={{ margin: 0 }}>Your link for {dollars(request.amount)} is ready</h2>
      <p className="muted" style={{ margin: 0 }}>
        Send it to the person paying you. The money is added to your balance when they pay.
      </p>
      <div className="addr">
        <span>{link}</span>
      </div>
      <button type="button" className="btn ink lg block" onClick={shareLink ?? copyLink}>
        <Icon name={shareLink ? "share" : "copy"} size={18} />
        {shareLink ? "Share link" : "Copy link"}
      </button>
      {shareLink && (
        <button type="button" className="btn line lg block" onClick={copyLink}>
          <Icon name="copy" size={18} />
          Copy link
        </button>
      )}
      <button type="button" className="btn ghost block" onClick={onAnother}>
        Ask for another payment
      </button>
    </section>
  );
}

function AskForm({ onMade }: { onMade: (request: PaymentRequest) => void }) {
  const queryClient = useQueryClient();
  const [usd, setUsd] = useState("");
  const [note, setNote] = useState("");
  const amount = Number(usd || 0);
  const ask = useMutation({
    mutationFn: () => receiveApi.ask(amount.toFixed(2), note.trim()),
    onSuccess: (request) => {
      void queryClient.invalidateQueries({ queryKey: dollarKeys.requests });
      onMade(request);
    },
  });
  function submit(event: FormEvent) {
    event.preventDefault();
    if (amount >= MIN_USD && !ask.isPending) ask.mutate();
  }
  return (
    <form className="card pad stack" onSubmit={submit}>
      <div className="field">
        <label htmlFor="ask-usd">How much, in dollars</label>
        <input
          className="inp num"
          id="ask-usd"
          inputMode="decimal"
          autoComplete="off"
          placeholder="20"
          value={usd}
          onChange={(event) => {
            const typed = cleanAmount(event.target.value);
            if (/^\d{0,6}(\.\d{0,2})?$/.test(typed)) setUsd(typed);
          }}
        />
        {amount > 0 && amount < MIN_USD && <span className="err">Ask for at least {dollars(MIN_USD)}.</span>}
      </div>
      <div className="field">
        <label htmlFor="ask-note">What it&apos;s for (optional)</label>
        <input
          className="inp"
          id="ask-note"
          maxLength={MAX_NOTE}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
        <span className="hint">The person paying sees this.</span>
      </div>
      {ask.isError && <Notice tone="bad">We couldn&apos;t make the link just now. Try again in a moment.</Notice>}
      <button type="submit" className="btn ink lg block" disabled={amount < MIN_USD || ask.isPending}>
        {ask.isPending ? "Making your link" : "Make a link"}
      </button>
    </form>
  );
}

function RequestRow({ request }: { request: PaymentRequest }) {
  const queryClient = useQueryClient();
  const { copyLink } = useLinkActions(request);
  const cancel = useMutation({
    mutationFn: () => receiveApi.cancel(request.request_id),
    onSettled: () => queryClient.invalidateQueries({ queryKey: dollarKeys.requests }),
  });
  return (
    <div className="row">
      <div className="t">
        <b>{dollars(request.amount)}</b>
        <span>{request.note || "No note"}</span>
      </div>
      {request.state === "paid" ? (
        <Chip tone="good">Paid {request.paid ? dollars(request.paid.landed) : ""}</Chip>
      ) : request.state === "cancelled" ? (
        <Chip>Cancelled</Chip>
      ) : (
        <>
          <button type="button" className="btn line sm" onClick={copyLink}>
            Copy link
          </button>
          <button type="button" className="btn ghost sm" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
            Cancel
          </button>
        </>
      )}
    </div>
  );
}

export function AskToPay() {
  const [made, setMade] = useState<PaymentRequest | null>(null);
  const requests = useQuery({ queryKey: dollarKeys.requests, queryFn: receiveApi.requests, refetchInterval: REFRESH_MS });
  const items = requests.data ?? [];
  const latest = items.find((request) => request.request_id === made?.request_id) ?? made;
  return (
    <>
      {latest?.state === "open" ? <NewLink request={latest} onAnother={() => setMade(null)} /> : <AskForm onMade={setMade} />}
      {items.length > 0 && (
        <section className="card">
          <div className="card-h">
            <h2>Your links</h2>
          </div>
          <div className="rows">
            {items.map((request) => (
              <RequestRow key={request.request_id} request={request} />
            ))}
          </div>
          <p className="hint" style={{ margin: 0, padding: "0 20px 16px" }}>
            Paid another way? Cancel the link so nobody pays it twice.
          </p>
        </section>
      )}
    </>
  );
}
