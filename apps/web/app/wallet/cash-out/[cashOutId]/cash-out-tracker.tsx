"use client";

import Link from "next/link";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Icon } from "../../../components/app/icons";
import { PageState, useCopy } from "../../../components/app/ui";
import { cashOutApi } from "../../../lib/cashout-api";
import { dollars } from "../../../lib/dollar-words";
import { dollarKeys } from "../../dollar/queries";
import { local } from "../cash-out-flow";
import { cashOutSteps, fromMinor, isCashOutFinal, outcomeOfCashOut, referenceLabel } from "../cash-out-words";

const POLL_MS = 3_000;

const noSubscribe = () => () => {};

function readRemembered(cashOutId: string) {
  try {
    return sessionStorage.getItem(`fliq.cash-out.${cashOutId}`);
  } catch {
    return null;
  }
}

function parseRemembered(raw: string | null): { name: string; institution: string } | null {
  try {
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function CashOutTracker({ cashOutId }: { cashOutId: string }) {
  const queryClient = useQueryClient();
  const copy = useCopy();
  // Who it went to is kept in this tab by the flow; the API's cash-out has no name on it.
  const raw = useSyncExternalStore(noSubscribe, () => readRemembered(cashOutId), () => null);
  const to = useMemo(() => parseRemembered(raw), [raw]);
  const cashOut = useQuery({
    queryKey: ["cash-out", cashOutId],
    queryFn: () => cashOutApi.cashOut(cashOutId),
    refetchInterval: (query) => (query.state.data && isCashOutFinal(query.state.data.state) ? false : POLL_MS),
  });
  const final = cashOut.data ? isCashOutFinal(cashOut.data.state) : false;

  useEffect(() => {
    if (!final) return;
    queryClient.invalidateQueries({ queryKey: dollarKeys.balance });
    queryClient.invalidateQueries({ queryKey: dollarKeys.activity });
  }, [final, queryClient]);

  if (cashOut.isPending) return <PageState message="Finding this cash-out" />;
  if (cashOut.isError)
    return (
      <PageState
        message={cashOut.error.message}
        action={
          <Link className="btn line" href="/wallet">
            Back to home
          </Link>
        }
      />
    );

  const c = cashOut.data;
  const name = to?.name ?? "the account";
  const outcome = outcomeOfCashOut(c.state);
  const receive = fromMinor(c.amount_out_minor);
  const fee = Number(c.total) - Number(c.amount);
  const steps = cashOutSteps(c.state, name);
  const title =
    outcome === "paid"
      ? "Paid"
      : outcome === "moving"
        ? "On its way"
        : outcome === "returning"
          ? "Coming back"
          : outcome === "returned"
            ? "Back in your balance"
            : "Stopped";

  return (
    <div className="page">
      <div className="head">
        <div>
          <h1>{title}</h1>
        </div>
      </div>
      <div style={{ maxWidth: 560, width: "100%", display: "flex", flexDirection: "column", gap: 16 }}>
        <section className="card">
          <div className="paid-hero">
            {outcome === "paid" && (
              <div className="okc">
                <Icon name="check" size={32} />
              </div>
            )}
            <div className="big num">{receive ? local(receive, c.currency) : dollars(c.amount)}</div>
            <div className="muted">
              {outcome === "paid"
                ? `landed with ${name}${to?.institution ? ` at ${to.institution}` : ""}`
                : outcome === "moving"
                  ? `on its way to ${name}`
                  : outcome === "returned"
                    ? `didn't reach ${name}. ${dollars(c.total)} is back in your balance.`
                    : `didn't reach ${name}`}
            </div>
          </div>
          <dl className="kv" style={{ margin: 0 }}>
            <div>
              <dt>You sent</dt>
              <dd className="num">{dollars(c.amount)}</dd>
            </div>
            {fee > 0 && (
              <div>
                <dt>Fee</dt>
                <dd className="num">{dollars(fee)}</dd>
              </div>
            )}
            <div>
              <dt>Rate</dt>
              <dd className="num">$1 = {local(c.rate, c.currency)}</dd>
            </div>
            {c.fiat_reference && (
              <div>
                <dt>{referenceLabel(c.currency)}</dt>
                <dd className="mono">{c.fiat_reference}</dd>
              </div>
            )}
          </dl>
          {c.fiat_reference && (
            <div style={{ display: "flex", padding: "16px 20px 20px" }}>
              <button
                type="button"
                className="btn line"
                style={{ flex: 1 }}
                onClick={() => copy(c.fiat_reference!, `${referenceLabel(c.currency)} copied`)}
              >
                <Icon name="copy" size={17} />
                Copy {referenceLabel(c.currency)}
              </button>
            </div>
          )}
        </section>
        <section className="card">
          <div className="card-h">
            <h2>{final ? "What happened" : "Live status"}</h2>
          </div>
          <div className="track">
            {steps.map((step) => (
              <div key={step.key} className={`tstep ${step.state === "bad" ? "wait" : step.state}`}>
                <span
                  className="tdot"
                  style={step.state === "bad" ? { background: "var(--bad-soft)", color: "var(--bad)" } : undefined}
                >
                  {step.state === "done" ? (
                    <Icon name="check" size={15} />
                  ) : step.state === "now" ? (
                    <Icon name="clock" size={15} />
                  ) : step.state === "bad" ? (
                    <Icon name="x" size={15} />
                  ) : null}
                </span>
                <div>
                  <b>{step.title}</b>
                </div>
              </div>
            ))}
          </div>
        </section>
        <div style={{ display: "flex", gap: 10 }}>
          {final ? (
            <>
              <Link className="btn line lg" style={{ flex: 1 }} href="/wallet/cash-out">
                Cash out again
              </Link>
              <Link className="btn ink lg" style={{ flex: 1 }} href="/wallet">
                Done
              </Link>
            </>
          ) : (
            <Link className="btn line lg block" href="/wallet">
              Back to home, it keeps going
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
