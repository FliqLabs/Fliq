"use client";

import { useState, useSyncExternalStore, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Icon } from "../../components/app/icons";
import { Avatar, Chip, Drawer, Notice, PageState, Spinner, useCopy, useToast } from "../../components/app/ui";
import { OfferChip, Snow, StringLights } from "../../components/festive";
import { forgetInvite, points, rememberedInvite, wholeUsd } from "../../lib/invite-code";
import { isChristmas } from "../../lib/offer";
import {
  inviterProblem,
  referralKeys,
  referralsApi,
  shownName,
  useInviterLookup,
  useReferrals,
  type ReferralFriend,
  type ReferralOverview,
} from "../../lib/referrals-api";
import { when } from "../activity-ui";

function statusLine(friend: ReferralFriend, qualify: string) {
  switch (friend.status) {
    case "joined":
      return `Joined ${when(friend.joined_at)}. Points when they move ${wholeUsd(qualify)}.`;
    case "qualified":
      return "Adding points";
    case "paid":
      return "Points added";
    case "refused":
      return "Not counted";
    case "expired":
      return "Didn't get going in time";
  }
}

function shareMessage(overview: ReferralOverview) {
  return `Join me on fliq, one dollar account for everything. Use my link and you start with ${points(overview.friend_points)}.`;
}

// One readable column: the page is a link and a short story, not a dashboard.
const PAGE = { maxWidth: 720 };

const noSubscribe = () => () => {};

function LinkCard({ overview, festive }: { overview: ReferralOverview; festive: boolean }) {
  const copy = useCopy();
  const link = overview.link!;
  const canShare = useSyncExternalStore(
    noSubscribe,
    () => typeof navigator.share === "function",
    () => false,
  );

  async function share() {
    try {
      await navigator.share({ title: "Join me on fliq", text: shareMessage(overview), url: link });
    } catch (error) {
      // Closing the share sheet is not a failure. Anything else falls back to copying.
      if (error instanceof DOMException && error.name === "AbortError") return;
      void copy(link, "Link copied");
    }
  }

  return (
    <section
      className="card pad"
      style={{
        display: "flex",
        alignItems: "center",
        gap: 12,
        flexWrap: "wrap",
        position: "relative",
        // Room for the string of lights along the top edge.
        ...(festive ? { paddingTop: 34 } : {}),
      }}
    >
      {festive && <StringLights />}
      <button
        type="button"
        onClick={() => void copy(link, "Link copied")}
        aria-label="Copy invite link"
        style={{ flex: "1 1 220px", minWidth: 0, textAlign: "left", cursor: "pointer" }}
      >
        <span className="hint" style={{ display: "block" }}>
          Your invite link
        </span>
        <b style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 16, marginTop: 2, overflowWrap: "anywhere" }}>
          {link.replace(/^https?:\/\//, "")}
          <span style={{ color: "var(--muted)", lineHeight: 0 }}>
            <Icon name="copy" size={15} />
          </span>
        </b>
      </button>
      <div style={{ display: "flex", gap: 8 }}>
        <button type="button" className="btn line" onClick={() => void copy(link, "Link copied")}>
          <Icon name="copy" size={16} />
          Copy
        </button>
        {canShare && (
          <button type="button" className="btn ink" onClick={() => void share()}>
            <Icon name="share" size={16} />
            Share
          </button>
        )}
      </div>
    </section>
  );
}

function HowItWorks({ overview }: { overview: ReferralOverview }) {
  const steps = [
    { title: "Share your link", text: "By chat, text or anywhere else." },
    { title: "Your friend joins with it", text: "Their sign-up fills your name in." },
    {
      title: "You both get points",
      text: `When they move ${wholeUsd(overview.qualify_usd)} in their first ${overview.window_days} days. Points double on fliq Plus.`,
    },
  ];
  return (
    <section className="card pad">
      <h2>How it works</h2>
      <div style={{ marginTop: 6 }}>
        {steps.map((step, index) => (
          <div key={step.title} className="tstep">
            <span className="tdot" style={{ background: "var(--ink)", color: "var(--ink-fg)", fontWeight: 700, fontSize: 12 }}>
              {index + 1}
            </span>
            <div>
              <b>{step.title}</b>
              <span>{step.text}</span>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function Totals({ overview }: { overview: ReferralOverview }) {
  return (
    <section className="card" style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
      <div className="stat">
        <span>This month</span>
        <b>{overview.this_month_points.toLocaleString("en-US")}</b>
      </div>
      <div className="stat" style={{ borderLeft: "1px solid var(--line)" }}>
        <span>Your points</span>
        <b>{overview.total_points.toLocaleString("en-US")}</b>
      </div>
      <div className="stat" style={{ borderLeft: "1px solid var(--line)" }}>
        <span>Friends</span>
        <b>
          {overview.qualified} of {overview.invited}
        </b>
      </div>
    </section>
  );
}

function Friends({ overview }: { overview: ReferralOverview }) {
  if (!overview.friends.length) {
    return (
      <section className="card">
        <div className="empty">
          <b style={{ display: "block", color: "var(--fg)" }}>No friends yet</b>
          Share your link and they show up here.
        </div>
      </section>
    );
  }
  return (
    <section className="card">
      <div className="card-h">
        <h2>Friends</h2>
      </div>
      <div className="rows">
        {overview.friends.map((friend) => (
          <div key={`${friend.name ?? friend.display_name ?? ""}-${friend.joined_at}`} className="row">
            <Avatar name={shownName(friend)} photo={friend.photo_url} />
            <div className="t">
              <b>{shownName(friend)}</b>
              <span>{statusLine(friend, overview.qualify_usd)}</span>
            </div>
            {friend.status === "paid" && (
              <div className="r">
                <b style={{ color: "var(--good)" }}>+{friend.points.toLocaleString("en-US")} pts</b>
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

function AddInviterDrawer({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [text, setText] = useState(() => rememberedInvite() ?? "");
  const check = useInviterLookup(text);
  const save = useMutation({
    mutationFn: (code: string) => referralsApi.setInviter(code),
    onSuccess: (joined) => {
      forgetInvite();
      void queryClient.invalidateQueries({ queryKey: referralKeys.overview });
      toast(`${shownName(joined.inviter)} added`);
      onClose();
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (check.state === "found" && !save.isPending) save.mutate(check.code);
  }

  return (
    <Drawer
      title="Who invited you?"
      onClose={onClose}
      footer={
        <button
          type="submit"
          form="add-inviter"
          className="btn ink lg block"
          disabled={check.state !== "found" || save.isPending}
        >
          {save.isPending ? <Spinner /> : "Save"}
        </button>
      }
    >
      <form id="add-inviter" onSubmit={submit} className="stack">
        <div className="field">
          <label htmlFor="inviter-code">Their fliq name, or the link they sent you</label>
          <input
            id="inviter-code"
            className="inp"
            value={text}
            onChange={(event) => {
              save.reset();
              setText(event.target.value);
            }}
            placeholder="@friend"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
          />
          <div aria-live="polite" style={{ minHeight: 28 }}>
            {save.isError ? (
              <p className="err" role="alert" style={{ margin: 0 }}>
                {inviterProblem(save.error)}
              </p>
            ) : check.state === "found" ? (
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                <Avatar name={shownName(check.inviter)} photo={check.inviter.photo_url} size="xs" />
                <Chip tone="good">{shownName(check.inviter)} invited you</Chip>
              </span>
            ) : check.state === "unknown" ? (
              <p className="err" style={{ margin: 0 }}>
                No one on fliq has that name
              </p>
            ) : check.state === "unreachable" ? (
              <p className="hint" style={{ margin: 0 }}>
                Can&apos;t check right now
              </p>
            ) : check.state === "invalid" ? (
              <p className="hint" style={{ margin: 0 }}>
                Use their fliq name, like @frank, or the link they sent.
              </p>
            ) : null}
          </div>
        </div>
      </form>
    </Drawer>
  );
}

export function InvitePage() {
  const referrals = useReferrals();
  const [adding, setAdding] = useState(false);

  if (referrals.isPending) {
    return (
      <div className="page" style={PAGE}>
        <div className="empty">
          <Spinner />
        </div>
      </div>
    );
  }
  if (referrals.isError) {
    return (
      <PageState
        message="We couldn't load your invite link just now."
        action={
          <button type="button" className="btn line sm" onClick={() => void referrals.refetch()}>
            Try again
          </button>
        }
      />
    );
  }

  const overview = referrals.data;
  const offer = overview.offer ?? null;
  if (!overview.enabled && offer) {
    // The offer is over. What it earned stays on show, and friends who joined in time still count.
    return (
      <div className="page" style={PAGE}>
        <div className="head">
          <div>
            <OfferChip offer={offer} ends="Ended" />
            <h1 style={{ marginTop: 10 }}>The {isChristmas(offer) ? "Christmas" : "limited"} offer has ended</h1>
            <p>
              New friends can no longer join with your link. Friends who joined in time still earn you points when
              they move {wholeUsd(overview.qualify_usd)} in their first {overview.window_days} days.
            </p>
          </div>
        </div>
        <Totals overview={overview} />
        <Friends overview={overview} />
      </div>
    );
  }
  if (!overview.enabled) {
    return (
      <div className="page" style={PAGE}>
        <div className="head">
          <div>
            <h1>Invite friends</h1>
          </div>
        </div>
        <section className="card pad">
          <b style={{ display: "block" }}>Invites open soon</b>
          <p className="muted" style={{ margin: "4px 0 0" }}>
            Your link will be here, ready to share.
          </p>
        </section>
      </div>
    );
  }

  const festive = isChristmas(offer);
  return (
    <div className="page" style={{ ...PAGE, ...(festive ? { position: "relative", isolation: "isolate" } : {}) }}>
      {festive && <Snow count={22} themed />}
      <div className="head">
        <div>
          {offer && <OfferChip offer={offer} />}
          <h1 style={offer ? { marginTop: 10 } : undefined}>Earn {points(overview.inviter_points)} for every friend</h1>
          <p>
            They get {points(overview.friend_points)} too, once they send or cash out {wholeUsd(overview.qualify_usd)}.
          </p>
        </div>
      </div>
      {overview.link ? <LinkCard overview={overview} festive={festive} /> : <Notice>Claim your fliq name to get your invite link.</Notice>}
      <HowItWorks overview={overview} />
      <Totals overview={overview} />
      {overview.inviter && (
        <section className="card pad" style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <Avatar name={shownName(overview.inviter)} photo={overview.inviter.photo_url} size="sm" />
          <b>{shownName(overview.inviter)} invited you</b>
        </section>
      )}
      {overview.can_set_inviter && !overview.inviter && (
        <button
          type="button"
          className="card pad"
          onClick={() => setAdding(true)}
          style={{ display: "flex", alignItems: "center", gap: 12, textAlign: "left", cursor: "pointer", width: "100%" }}
        >
          <Icon name="user" />
          <span style={{ flex: 1, minWidth: 0 }}>
            <b style={{ display: "block" }}>Add who invited you</b>
            <span className="hint">Add their name in your first week and you both get points.</span>
          </span>
          <span style={{ color: "var(--muted)", lineHeight: 0 }}>
            <Icon name="chevR" size={16} />
          </span>
        </button>
      )}
      <Friends overview={overview} />
      {adding && <AddInviterDrawer onClose={() => setAdding(false)} />}
    </div>
  );
}
