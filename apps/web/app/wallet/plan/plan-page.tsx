"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Icon, type IconName } from "../../components/app/icons";
import { Chip, IconBubble, Notice, PageState, useCopy } from "../../components/app/ui";
import { dollarMode } from "../../lib/dollar-flag";
import { dollars } from "../../lib/dollar-words";
import { ApiError } from "../../lib/fliq-api";
import { approveWithPasskey } from "../../lib/passkey-stamp";
import { planApi, type PlanOverview, type PlusPurchase, type Referrals } from "../../lib/plan-api";
import { isMember, leftShare, points, sendsLine, shortDate } from "../../lib/plan-words";
import { dollarKeys } from "../dollar/queries";

const planKeys = { plan: ["plan"] as const, referrals: ["referrals"] as const };

function usePlan() {
  return useQuery({
    queryKey: planKeys.plan,
    queryFn: planApi.plan,
    // While a Plus payment is landing, look again until the plan is on.
    refetchInterval: (query) => (query.state.data?.pending ? 4_000 : false),
  });
}

function Perk({ icon, title, text }: { icon: IconName; title: string; text: string }) {
  return (
    <div className="row">
      <IconBubble name={icon} size="sm" />
      <div className="t">
        <b>{title}</b>
        <span style={{ whiteSpace: "normal" }}>{text}</span>
      </div>
    </div>
  );
}

function Sends({ plan }: { plan: PlanOverview }) {
  const share = leftShare(plan);
  const fee = Number(plan.fee_usd);
  return (
    <section className="card pad stack" aria-label="Your sends">
      <div className="stack" style={{ gap: 8 }}>
        <span className="flabel">Your sends</span>
        {plan.enabled ? (
          <>
            <b className="num" style={{ fontSize: 17 }}>
              {sendsLine(plan)}
            </b>
            <div className={`bar ${share > 0 ? "good" : ""}`} aria-hidden="true">
              <i style={{ width: `${share * 100}%` }} />
            </div>
            <span className="hint">
              {plan.plan === "free"
                ? `After these, each send costs ${dollars(plan.fee_usd)}.${
                    plan.resets_at ? ` More come back from ${shortDate(plan.resets_at)}.` : ""
                  }`
                : fee > 0
                  ? `After these, each send costs ${dollars(plan.fee_usd)} until your Plus ends.`
                  : "Sends to people and wallets."}
            </span>
          </>
        ) : (
          <b style={{ fontSize: 17 }}>Every send is free right now.</b>
        )}
      </div>
    </section>
  );
}

function Confirm({
  draft,
  plan,
  onBack,
  onDone,
}: {
  draft: PlusPurchase;
  plan: PlanOverview;
  onBack: () => void;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const approve = useMutation({
    mutationFn: async () => {
      const stamp = dollarMode === "mock" ? "{}" : await approveWithPasskey(draft.approval);
      return planApi.approve(draft, stamp);
    },
    onSuccess: async () => {
      onDone();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: planKeys.plan }),
        queryClient.invalidateQueries({ queryKey: dollarKeys.balance }),
        queryClient.invalidateQueries({ queryKey: dollarKeys.activity }),
      ]);
    },
  });
  return (
    <section className="card pad stack" aria-label="Confirm fliq Plus">
      <h2>Confirm fliq Plus</h2>
      <dl className="kv" style={{ margin: "0 -20px" }}>
        <div>
          <dt>You pay</dt>
          <dd className="num">{dollars(draft.usd)}</dd>
        </div>
        <div>
          <dt>You get</dt>
          <dd>
            {plan.plus.covered_sends} covered sends, {plan.plus.points_multiplier}x points
          </dd>
        </div>
        <div>
          <dt>For</dt>
          <dd>{plan.plus.days} days</dd>
        </div>
        <div>
          <dt>Renews</dt>
          <dd>Never by itself</dd>
        </div>
      </dl>
      {isMember(plan) && plan.ends_at && (
        <span className="hint">Your new days start when your current Plus ends on {shortDate(plan.ends_at)}.</span>
      )}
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
      <button type="button" className="btn ghost block" disabled={approve.isPending} onClick={onBack}>
        Not now
      </button>
    </section>
  );
}

function useBuy(onDraft: (draft: PlusPurchase) => void) {
  return useMutation({ mutationFn: planApi.buyPlus, onSuccess: onDraft });
}

function BuyError({ error }: { error: Error }) {
  const short = error instanceof ApiError && error.status === 422;
  return (
    <Notice tone={short ? "warn" : "bad"}>
      {error.message}
      {short && (
        <>
          {" "}
          <Link className="link" href="/wallet/add">
            Add money
          </Link>
        </>
      )}
    </Notice>
  );
}

function Offer({ plan, onDraft }: { plan: PlanOverview; onDraft: (draft: PlusPurchase) => void }) {
  const buy = useBuy(onDraft);
  const price = dollars(plan.plus.price_usd);
  return (
    <section className="card stack" aria-label="fliq Plus" style={{ gap: 0 }}>
      <div className="card-h">
        <h2>fliq Plus</h2>
        <b className="num">{price}</b>
      </div>
      <div className="rows">
        <Perk
          icon="zap"
          title={`${plan.plus.covered_sends} covered sends`}
          text={`No fee for ${plan.plus.days} days. You get ${plan.free.covered_sends} now.`}
        />
        <Perk
          icon="users"
          title={`${plan.plus.points_multiplier}x points`}
          text="Every friend who joins earns you double."
        />
        <Perk icon="refresh" title="One payment" text="No subscription. It ends on its own." />
      </div>
      <div className="stack" style={{ padding: "4px 20px 20px", gap: 10 }}>
        {buy.isError && <BuyError error={buy.error} />}
        <button
          type="button"
          className="btn ink lg block"
          disabled={buy.isPending}
          onClick={() => buy.mutate()}
        >
          Get fliq Plus for {price}
        </button>
        <span className="hint" style={{ textAlign: "center" }}>
          One {price} payment from your balance
        </span>
      </div>
    </section>
  );
}

function Member({
  plan,
  joined,
  onDraft,
}: {
  plan: PlanOverview;
  joined: boolean;
  onDraft: (draft: PlusPurchase) => void;
}) {
  const buy = useBuy(onDraft);
  return (
    <section className="card stack" aria-label="Your fliq Plus" style={{ gap: 0 }}>
      <div className="card-h">
        <h2>You&apos;re on fliq Plus</h2>
        <Chip tone="good" dot>
          {plan.pending && plan.plan !== "plus" ? "Starting" : "Plus"}
        </Chip>
      </div>
      <div className="stack" style={{ padding: "12px 20px 0", gap: 12 }}>
        {joined && (
          <Notice tone="good" icon="check">
            Welcome to fliq Plus.
          </Notice>
        )}
        {plan.pending && plan.plan !== "plus" && (
          <p className="muted" style={{ margin: 0 }}>
            It starts as soon as your payment lands.
          </p>
        )}
      </div>
      <dl className="kv" style={{ margin: "12px 0 0" }}>
        <div>
          <dt>Covered sends</dt>
          <dd className="num">
            {plan.plan === "plus"
              ? `${plan.covered_sends_left} of ${plan.covered_sends} left`
              : `${plan.plus.covered_sends} every ${plan.plus.days} days`}
          </dd>
        </div>
        <div>
          <dt>Points</dt>
          <dd>{plan.plus.points_multiplier}x on every friend who joins</dd>
        </div>
        <div>
          <dt>Ends</dt>
          <dd>{plan.ends_at ? shortDate(plan.ends_at) : `${plan.plus.days} days after it starts`}</dd>
        </div>
        <div>
          <dt>Renews</dt>
          <dd>Only if you add more days</dd>
        </div>
      </dl>
      {plan.plan === "plus" && !plan.pending && (
        <div className="stack" style={{ padding: "12px 20px 16px", gap: 10, borderTop: "1px solid var(--line)" }}>
          {buy.isError && <BuyError error={buy.error} />}
          <button
            type="button"
            className="btn line block"
            disabled={buy.isPending}
            onClick={() => buy.mutate()}
          >
            Add {plan.plus.days} more days for {dollars(plan.plus.price_usd)}
          </button>
        </div>
      )}
    </section>
  );
}

function Invite({ referrals, multiplier }: { referrals: Referrals; multiplier: number }) {
  const copy = useCopy();
  const each = referrals.inviter_points * multiplier;
  return (
    <div className="stack" style={{ padding: "0 20px", gap: 10 }}>
      <span className="hint">
        Invite friends. You get {points(each)} when a friend moves {dollars(referrals.qualify_usd)} within{" "}
        {referrals.window_days} days of joining, and they get {points(referrals.friend_points)}.
      </span>
      {referrals.link ? (
        <button
          type="button"
          className="btn line block"
          onClick={() => copy(referrals.link!, "Invite link copied")}
        >
          <Icon name="copy" size={16} />
          Copy invite link
        </button>
      ) : (
        <Link className="btn line block" href="/claim-name">
          Pick a fliq name to get your invite link
        </Link>
      )}
    </div>
  );
}

function Points({ plan }: { plan: PlanOverview }) {
  const referrals = useQuery({ queryKey: planKeys.referrals, queryFn: planApi.referrals });
  const recent = plan.history.slice(0, 5);
  return (
    <section className="card stack" aria-label="Points" style={{ gap: 12, paddingBottom: 16 }}>
      <div className="card-h">
        <h2>Points</h2>
        {plan.points.multiplier > 1 && <Chip tone="acc">{plan.points.multiplier}x</Chip>}
      </div>
      <div style={{ padding: "0 20px" }}>
        <div className="big num" style={{ fontSize: 40 }}>
          {plan.points.balance.toLocaleString("en-US")}
        </div>
        <span className="hint">
          {plan.points.this_month > 0 ? `${points(plan.points.this_month)} this month` : "Points come from inviting friends"}
        </span>
      </div>
      {referrals.data?.enabled && <Invite referrals={referrals.data} multiplier={plan.points.multiplier} />}
      {recent.length > 0 && (
        <div className="rows" style={{ paddingBottom: 0 }}>
          {recent.map((award) => (
            <div key={`${award.kind}-${award.at}`} className="row">
              <IconBubble name="users" size="sm" />
              <div className="t">
                <b>{award.note ?? "Points"}</b>
                <span>{shortDate(award.at)}</span>
              </div>
              <div className="r">
                <b className="good">+{award.points.toLocaleString("en-US")}</b>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export function PlanPage() {
  const plan = usePlan();
  const [draft, setDraft] = useState<PlusPurchase | null>(null);
  const [joined, setJoined] = useState(false);

  if (plan.isError) return <PageState message={plan.error.message} />;
  if (!plan.data) return <PageState message="Opening fliq Plus" />;
  const data = plan.data;
  const member = isMember(data) || joined;

  return (
    <div className="page" style={{ maxWidth: 640 }}>
      <div className="head">
        <div>
          <h1>fliq Plus</h1>
          <p>{member ? "Your sends are on us." : "A month of sends on us, and double points."}</p>
        </div>
      </div>
      <div className="stack">
        {draft ? (
          <Confirm
            draft={draft}
            plan={data}
            onBack={() => setDraft(null)}
            onDone={() => {
              setDraft(null);
              setJoined(true);
            }}
          />
        ) : member ? (
          <Member plan={{ ...data, pending: data.pending || (joined && data.plan !== "plus") }} joined={joined} onDraft={setDraft} />
        ) : (
          data.enabled && <Offer plan={data} onDraft={setDraft} />
        )}
        {!draft && !member && <Sends plan={data} />}
        {!draft && <Points plan={data} />}
      </div>
    </div>
  );
}
