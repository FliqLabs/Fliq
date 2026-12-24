"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Icon } from "../../components/app/icons";
import { Notice } from "../../components/app/ui";
import { dollarMode } from "../../lib/dollar-flag";
import { dollars } from "../../lib/dollar-words";
import {
  earnApi,
  type EarnDirection,
  type EarnDraft,
  type EarnOverview,
  type EarnProduct,
} from "../../lib/earn-api";
import { percent, yearly } from "../../lib/earn-sim";
import { ApiError } from "../../lib/fliq-api";
import { approveWithPasskey } from "../../lib/passkey-stamp";
import { dollarKeys, useDollarBalance } from "../dollar/queries";
import { earnKeys } from "./queries";

const held = (product: EarnProduct) => Number(product.balance_usd) || 0;
const rateOf = (product: EarnProduct) => Number(product.apy) || 0;

function Done({
  direction,
  draft,
  product,
  sendId,
  onClose,
}: {
  direction: EarnDirection;
  draft: EarnDraft;
  product: EarnProduct;
  sendId: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const status = useQuery({
    queryKey: ["earn", "move", sendId],
    queryFn: async () => {
      const send = await earnApi.status(sendId);
      if (send.state === "confirmed" || send.state === "failed") {
        await queryClient.invalidateQueries({ queryKey: earnKeys.overview });
        await queryClient.invalidateQueries({ queryKey: dollarKeys.balance });
      }
      return send;
    },
    refetchInterval: (query) => {
      const state = query.state.data?.state;
      return state === "confirmed" || state === "failed" ? false : 1_500;
    },
  });
  const state = status.data?.state;

  if (state === "failed")
    return (
      <section className="card pad stack" style={{ alignItems: "flex-start" }}>
        <h1 style={{ margin: 0 }}>That didn&apos;t go through</h1>
        <p className="muted" style={{ margin: 0 }}>
          Nothing moved. Your dollars are where they were.
        </p>
        <button type="button" className="btn ink lg" onClick={onClose}>
          Done
        </button>
      </section>
    );

  const landed = state === "confirmed";
  return (
    <section className="card pad stack" style={{ alignItems: "flex-start" }}>
      <span className="okc">
        <Icon name="check" size={28} />
      </span>
      <h1 style={{ margin: 0 }} className="num">
        {direction === "in" ? `${dollars(draft.usd)} is in Earn` : `${dollars(draft.usd)} is back in your balance`}
      </h1>
      <p className="muted" style={{ margin: 0 }}>
        {direction === "in"
          ? `It earns ${percent(product.apy)} a year${landed ? "." : ", starting in a few seconds."}`
          : landed
            ? "Ready to send or cash out."
            : "It shows in your balance in a few seconds."}
      </p>
      <button type="button" className="btn ink lg" onClick={onClose}>
        Done
      </button>
    </section>
  );
}

function Review({
  direction,
  draft,
  product,
  onApproved,
  onExpired,
}: {
  direction: EarnDirection;
  draft: EarnDraft;
  product: EarnProduct;
  onApproved: (sendId: string) => void;
  onExpired: () => void;
}) {
  const approve = useMutation({
    mutationFn: async () => {
      const stamp = dollarMode === "mock" ? "{}" : await approveWithPasskey(draft.approval);
      return earnApi.approve(draft.send_id, stamp);
    },
    onSuccess: (result) => onApproved(result.send_id),
    onError: (error) => {
      if (error instanceof ApiError && error.code === "send_expired") onExpired();
    },
  });
  return (
    <div className="stack">
      <dl className="kv" style={{ margin: 0 }}>
        <div>
          <dt>{direction === "in" ? "Put in" : "Take out"}</dt>
          <dd className="num">
            <b>{dollars(draft.usd)}</b>
          </dd>
        </div>
        {direction === "in" && (
          <div>
            <dt>Earns</dt>
            <dd className="num">{percent(product.apy)} a year</dd>
          </div>
        )}
        <div>
          <dt>Fee</dt>
          <dd>{Number(draft.fee_usd) > 0 ? dollars(draft.fee_usd) : "Free"}</dd>
        </div>
        <div>
          <dt>Lands</dt>
          <dd>In a few seconds</dd>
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

function PickPosition({ choices, onPick }: { choices: EarnProduct[]; onPick: (product: EarnProduct) => void }) {
  return (
    <div className="stack">
      <span className="flabel">Take out from</span>
      <div className="rows" style={{ padding: 0 }}>
        {choices.map((product) => (
          <button key={product.id} type="button" className="row" onClick={() => onPick(product)}>
            <div className="t">
              <b className="num">{dollars(product.balance_usd)}</b>
              <span className="muted">Earning {percent(product.apy)} a year</span>
            </div>
            <Icon name="chevR" size={16} />
          </button>
        ))}
      </div>
    </div>
  );
}

export function EarnMoveFlow({
  direction,
  overview,
  onClose,
}: {
  direction: EarnDirection;
  overview: EarnOverview;
  onClose: () => void;
}) {
  const balance = useDollarBalance();
  const byRate = [...overview.products].sort((a, b) => rateOf(b) - rateOf(a));
  const withMoney = overview.products.filter((product) => held(product) > 0).sort((a, b) => held(b) - held(a));
  // Money goes in at the best rate. Taking out asks which only when more than one holds money.
  const [product, setProduct] = useState<EarnProduct | null>(
    direction === "in" ? (byRate[0] ?? null) : withMoney.length === 1 ? withMoney[0] : null,
  );
  const [usd, setUsd] = useState("");
  const [all, setAll] = useState(false);
  const [sendId, setSendId] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);

  const amount = Number(usd || 0);
  const available =
    direction === "in" ? (balance.data ? Number(balance.data.usd) : null) : product ? held(product) : null;
  const tooMuch = available != null && amount > available + 0.000_001;
  const draft = useMutation({
    mutationFn: () =>
      earnApi.draftMove(
        all
          ? { product: product!.id, direction: "out", all: true }
          : { product: product!.id, direction, usd: amount.toFixed(2) },
      ),
  });

  const title = direction === "in" ? "Put money in Earn" : "Take money out";

  if (sendId && draft.data && product)
    return (
      <div className="page">
        <Done direction={direction} draft={draft.data} product={product} sendId={sendId} onClose={onClose} />
      </div>
    );

  return (
    <div className="page">
      <div className="head">
        <div>
          <h1>{title}</h1>
          {available != null && (
            <p className="num">
              {direction === "in" ? `You have ${dollars(available)}` : `${dollars(available)} in Earn`}
            </p>
          )}
        </div>
        <button type="button" className="btn line" onClick={onClose}>
          Cancel
        </button>
      </div>
      <section className="card pad stack">
        {!product && <PickPosition choices={withMoney} onPick={setProduct} />}
        {product && !draft.data && (
          <div className="stack">
            <div className="field">
              <label htmlFor="earn-usd">Amount in dollars</label>
              <input
                className="inp num"
                id="earn-usd"
                inputMode="decimal"
                autoComplete="off"
                autoFocus
                placeholder="0.00"
                value={usd}
                onChange={(event) => {
                  setAll(false);
                  setUsd(
                    event.target.value
                      .replace(/[^\d.]/g, "")
                      .replace(/(\..*)\./g, "$1")
                      .replace(/(\.\d{2})\d+/, "$1")
                      .slice(0, 10),
                  );
                }}
              />
            </div>
            <p className="muted num" style={{ margin: 0 }}>
              {tooMuch
                ? direction === "in"
                  ? "That's more than you have."
                  : "That's more than is in Earn."
                : direction === "in" && amount > 0
                  ? `Earns about ${dollars(yearly(amount, rateOf(product)))} a year`
                  : " "}
            </p>
            {direction === "out" && available != null && available > 0 && (
              <button
                type="button"
                className="link"
                style={{ alignSelf: "flex-start" }}
                onClick={() => {
                  setUsd(available.toFixed(2));
                  setAll(true);
                }}
              >
                Take out all
              </button>
            )}
            {expired && <Notice tone="warn">That took too long, so nothing moved. Review it again.</Notice>}
            {draft.isError && <Notice tone="bad">{draft.error.message}</Notice>}
            <button
              type="button"
              className="btn ink lg block"
              disabled={amount <= 0 || tooMuch || draft.isPending}
              onClick={() => {
                setExpired(false);
                draft.mutate();
              }}
            >
              Review
            </button>
          </div>
        )}
        {product && draft.data && (
          <Review
            direction={direction}
            draft={draft.data}
            product={product}
            onApproved={setSendId}
            onExpired={() => {
              setExpired(true);
              draft.reset();
            }}
          />
        )}
      </section>
    </div>
  );
}
