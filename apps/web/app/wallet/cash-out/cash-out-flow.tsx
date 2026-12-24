"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Icon } from "../../components/app/icons";
import { Avatar, Notice } from "../../components/app/ui";
import {
  cashOutApi,
  CashOutError,
  type CashOutDraft,
  type CashOutInstitution,
  type CashOutRecipient,
  type CheckedAccount,
} from "../../lib/cashout-api";
import { dollarMode } from "../../lib/dollar-flag";
import { dollars } from "../../lib/dollar-words";
import { formatAmount } from "../../lib/money";
import { approveWithPasskey } from "../../lib/passkey-stamp";
import { dollarKeys, useDollarBalance } from "../dollar/queries";
import {
  CASH_OUT_COUNTRIES,
  countryByCode,
  countryByCurrency,
  partnerMostUsd,
  type CashOutCountry,
} from "./cash-out-words";

type Step = "where" | "country" | "method" | "institution" | "number" | "amount" | "review";
type Method = "bank" | "mobile_money";
type Target = { recipientId: string; name: string; institution: string; country: CashOutCountry | undefined };

/** How long a drafted cash-out is offered before Confirm asks for a fresh one (iOS PayFlow.draftLifetime). */
const DRAFT_LIFETIME_MS = 120_000;
/** A draft older than this gets a fresh request to stamp before the passkey is asked (POST /sends/{id}/renew). */
const RENEW_AFTER_MS = 5_000;

export const cashOutKeys = {
  recipients: ["cash-out", "recipients"] as const,
  institutions: (country: string) => ["cash-out", "institutions", country] as const,
  rate: (currency: string) => ["cash-out", "rate", currency] as const,
};

export function local(amount: string | number, currency: string) {
  const country = countryByCurrency(currency);
  return country ? formatAmount(amount, country.symbol, country.decimals) : `${amount} ${currency}`;
}

function cleanDollars(typed: string) {
  const digits = typed.replace(/[^\d.]/g, "");
  const [whole, ...rest] = digits.split(".");
  const trimmed = whole.replace(/^0+(?=\d)/, "").slice(0, 7);
  return rest.length ? `${trimmed || "0"}.${rest.join("").slice(0, 2)}` : trimmed;
}

function Back({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="btn ghost sm" onClick={onClick} style={{ alignSelf: "flex-start" }}>
      <Icon name="arrowL" size={16} />
      Back
    </button>
  );
}

function Heading({ title, detail }: { title: string; detail?: string }) {
  return (
    <div>
      <h2 style={{ margin: 0 }}>{title}</h2>
      {detail && (
        <p className="muted" style={{ margin: "4px 0 0" }}>
          {detail}
        </p>
      )}
    </div>
  );
}

/* Step 1: a saved account, or a new one. */
function Where({ onPick, onNew }: { onPick: (target: Target) => void; onNew: () => void }) {
  const saved = useQuery({ queryKey: cashOutKeys.recipients, queryFn: cashOutApi.recipients });
  const items = [...(saved.data ?? [])].sort((a, b) => Number(!!b.default) - Number(!!a.default) || Number(!!b.own) - Number(!!a.own));
  return (
    <div className="stack">
      <Heading title="Where should it go?" detail="Your bank or mobile money, in any country fliq pays." />
      {saved.isError && <Notice tone="bad">{saved.error.message}</Notice>}
      <div className="rows" style={{ padding: 0 }}>
        {items.map((recipient) => (
          <SavedRow key={recipient.recipient_id} recipient={recipient} onPick={onPick} />
        ))}
        <button type="button" className="row" onClick={onNew}>
          <Icon name="plus" size={18} />
          <div className="t">
            <b>New account</b>
            <span>Bank or mobile money</span>
          </div>
          <Icon name="chevR" size={16} />
        </button>
      </div>
    </div>
  );
}

function SavedRow({ recipient, onPick }: { recipient: CashOutRecipient; onPick: (target: Target) => void }) {
  const country = countryByCurrency(recipient.currency) ?? countryByCode(recipient.country);
  const institution = recipient.bank_name ?? recipient.bank.name;
  return (
    <button
      type="button"
      className="row"
      onClick={() =>
        onPick({ recipientId: recipient.recipient_id, name: recipient.account_name, institution, country })
      }
    >
      <Avatar name={recipient.account_name} size="sm" />
      <div className="t">
        <b>{recipient.account_name}</b>
        <span>
          {institution} •••• {recipient.account_last4}
          {country ? ` · ${country.flag} ${country.currency}` : ""}
        </span>
      </div>
      {recipient.default && <span className="muted" style={{ fontSize: 12 }}>Default</span>}
      <Icon name="chevR" size={16} />
    </button>
  );
}

/* Step 2: the country, which sets the currency. */
function CountryStep({ onPick }: { onPick: (country: CashOutCountry) => void }) {
  return (
    <div className="stack">
      <Heading title="Which country?" detail="They get it in that country's money." />
      <div className="rows" style={{ padding: 0 }}>
        {CASH_OUT_COUNTRIES.map((country) => (
          <button key={country.code} type="button" className="row" onClick={() => onPick(country)}>
            <span style={{ fontSize: 22, lineHeight: 1 }} aria-hidden>
              {country.flag}
            </span>
            <div className="t">
              <b>{country.name}</b>
              <span>
                {country.currencyName}, {country.currency}
              </span>
            </div>
            <Icon name="chevR" size={16} />
          </button>
        ))}
      </div>
    </div>
  );
}

/* Step 3, only where both exist: bank or mobile money. */
function MethodStep({ country, onPick }: { country: CashOutCountry; onPick: (method: Method) => void }) {
  return (
    <div className="stack">
      <Heading title="Bank or mobile money?" />
      <div className="tiles">
        <button type="button" className="tile" onClick={() => onPick("bank")}>
          <Icon name="bank" size={20} />
          <div>
            <b>Bank account</b>
            <span>Any bank in {country.name}</span>
          </div>
        </button>
        <button type="button" className="tile" onClick={() => onPick("mobile_money")}>
          <Icon name="zap" size={20} />
          <div>
            <b>Mobile money</b>
            <span>Lands in seconds</span>
          </div>
        </button>
      </div>
    </div>
  );
}

/* Step 4: the bank or mobile money provider. */
function InstitutionStep({
  options,
  method,
  onPick,
}: {
  options: CashOutInstitution[];
  method: Method;
  onPick: (institution: CashOutInstitution) => void;
}) {
  const [query, setQuery] = useState("");
  const typed = query.trim().toLowerCase();
  const shown = options.filter((item) => !typed || item.name.toLowerCase().includes(typed));
  const noun = method === "bank" ? "bank" : "mobile money provider";
  return (
    <div className="stack">
      <Heading title={`Which ${noun}?`} />
      {options.length > 8 && (
        <div className="search">
          <Icon name="search" size={16} />
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={`Search ${method === "bank" ? "banks" : "providers"}`}
            aria-label={`Search ${method === "bank" ? "banks" : "providers"}`}
          />
        </div>
      )}
      <div className="rows" style={{ padding: 0, maxHeight: 420, overflowY: "auto" }}>
        {shown.map((item) => (
          <button key={item.code} type="button" className="row" onClick={() => onPick(item)}>
            <Avatar name={item.name} size="sm" />
            <div className="t">
              <b>{item.name}</b>
            </div>
            <Icon name="chevR" size={16} />
          </button>
        ))}
        {shown.length === 0 && <div className="empty">Nothing by that name.</div>}
      </div>
    </div>
  );
}

/* Step 5: the number. The name is checked with the bank as soon as it is long enough. */
function NumberStep({
  country,
  institution,
  onSaved,
}: {
  country: CashOutCountry;
  institution: CashOutInstitution;
  onSaved: (target: Target) => void;
}) {
  const queryClient = useQueryClient();
  const [number, setNumber] = useState("");
  const mobile = institution.type === "mobile_money";
  const [shortest, longest] = country.digits;
  const complete = number.length >= shortest && number.length <= longest;
  const lookup = { bank: institution.code, number, country: country.code };
  const verify = useMutation({ mutationFn: () => cashOutApi.verify(lookup) });
  const save = useMutation({
    mutationFn: () => cashOutApi.saveRecipient(lookup),
    onSuccess: (recipient) => {
      queryClient.invalidateQueries({ queryKey: cashOutKeys.recipients });
      onSaved({ recipientId: recipient.recipient_id, name: recipient.account_name, institution: institution.name, country });
    },
  });

  const { mutate: check, reset } = verify;
  useEffect(() => {
    reset();
    if (!complete) return;
    const timer = setTimeout(() => check(), 350);
    return () => clearTimeout(timer);
  }, [complete, number, check, reset]);

  const checked: CheckedAccount | undefined = verify.data;
  return (
    <div className="stack">
      <Heading title={mobile ? "Their phone number" : "Their account number"} detail={`We check it with ${institution.name} first.`} />
      <div className="field">
        <label htmlFor="cash-out-number">{mobile ? "Phone number" : "Account number"}</label>
        <input
          className="inp num"
          id="cash-out-number"
          inputMode="numeric"
          autoComplete="off"
          autoFocus
          maxLength={longest}
          placeholder={shortest === longest ? `${shortest} digits` : `${shortest} to ${longest} digits`}
          value={number}
          onChange={(event) => setNumber(event.target.value.replace(/\D/g, "").slice(0, longest))}
        />
      </div>
      {verify.isPending && <Notice icon="spin">Checking with {institution.name}</Notice>}
      {verify.isError && <Notice tone="bad">{verify.error.message}</Notice>}
      {checked && (
        <div className="verified">
          <Icon name="check" size={22} />
          <div>
            <b>{checked.account_name}</b>
            <span>Name on the {checked.institution || institution.name} account</span>
          </div>
        </div>
      )}
      {save.isError && <Notice tone="bad">{save.error.message}</Notice>}
      <button
        type="button"
        className="btn ink lg block"
        disabled={!verify.isSuccess || save.isPending}
        onClick={() => save.mutate()}
      >
        Continue
      </button>
    </div>
  );
}

/* Step 6: the amount, on its own screen. */
function AmountStep({
  target,
  usd,
  setUsd,
  onDrafted,
}: {
  target: Target;
  usd: string;
  setUsd: (usd: string) => void;
  onDrafted: (draft: CashOutDraft) => void;
}) {
  const balance = useDollarBalance();
  const currency = target.country?.currency;
  const rate = useQuery({
    queryKey: cashOutKeys.rate(currency ?? ""),
    queryFn: () => cashOutApi.rate(currency!),
    enabled: !!currency,
    retry: false,
    staleTime: 30_000,
  });
  const amount = Number(usd || 0);
  const available = balance.data ? Number(balance.data.usd) : null;
  const tooMuch = available != null && amount > available;
  const draft = useMutation({
    mutationFn: (dollarsToSend: string) => cashOutApi.draft(target.recipientId, dollarsToSend),
    onSuccess: onDrafted,
  });
  const error = draft.error instanceof CashOutError ? draft.error : null;
  const most = error?.code === "no_route" ? partnerMostUsd(error.maxAmount) : null;
  const offerMost = most != null && Number(most) < amount;
  // Only a guide: Review shows what the payout partner quoted.
  const estimate = currency && rate.data && amount > 0 ? (amount * rate.data.rate).toFixed(2) : null;

  return (
    <div className="stack">
      <div className="row" style={{ padding: 0 }}>
        <Avatar name={target.name} size="sm" />
        <div className="t">
          <b>{target.name}</b>
          <span>
            {target.institution}
            {target.country ? ` · ${target.country.flag} ${target.country.name}` : ""}
          </span>
        </div>
      </div>
      <label className="amtbox" htmlFor="cash-out-usd" style={{ padding: "18px 0 4px" }}>
        <span className="cs">$</span>
        <input
          id="cash-out-usd"
          inputMode="decimal"
          autoComplete="off"
          autoFocus
          aria-label="Amount in dollars"
          placeholder="0"
          value={usd}
          onChange={(event) => {
            setUsd(cleanDollars(event.target.value));
            draft.reset();
          }}
        />
      </label>
      <p className="muted num" style={{ margin: 0 }}>
        {estimate && currency
          ? `About ${local(estimate, currency)} at $1 = ${local(rate.data!.rate, currency)}`
          : available != null
            ? `You have ${dollars(available)}`
            : " "}
      </p>
      {estimate && available != null && (
        <p className="muted num" style={{ margin: 0, fontSize: 13 }}>
          You have {dollars(available)}
        </p>
      )}
      {tooMuch && <Notice tone="warn">That&apos;s more than you have.</Notice>}
      {draft.isError && <Notice tone="bad">{draft.error.message}</Notice>}
      {offerMost && (
        <button
          type="button"
          className="btn line lg block"
          disabled={draft.isPending}
          onClick={() => {
            setUsd(most);
            draft.mutate(most);
          }}
        >
          Send {dollars(most)} now, the rest after
        </button>
      )}
      <button
        type="button"
        className="btn ink lg block"
        disabled={amount <= 0 || tooMuch || draft.isPending}
        onClick={() => draft.mutate(amount.toFixed(2))}
      >
        Continue
      </button>
    </div>
  );
}

/* Step 7: what moves, then the passkey. */
function ReviewStep({
  target,
  draft,
  draftedAt,
  onRedraft,
  onApproved,
}: {
  target: Target;
  draft: CashOutDraft;
  draftedAt: number;
  onRedraft: (draft: CashOutDraft, note: string) => void;
  onApproved: (draft: CashOutDraft) => void;
}) {
  const queryClient = useQueryClient();
  const stale = useRef(false);
  const approve = useMutation({
    mutationFn: async () => {
      const age = Date.now() - draftedAt;
      if (age > DRAFT_LIFETIME_MS) {
        onRedraft(await cashOutApi.draft(target.recipientId, draft.usd), "The price ran out, so here is a fresh one. Check it and confirm.");
        return null;
      }
      let approval = draft.approval;
      if (dollarMode !== "mock" && (stale.current || age > RENEW_AFTER_MS)) {
        try {
          approval = (await cashOutApi.renew(draft.send_id)).approval;
        } catch (error) {
          if (error instanceof CashOutError && error.status === 410) {
            onRedraft(await cashOutApi.draft(target.recipientId, draft.usd), "The price ran out, so here is a fresh one. Check it and confirm.");
            return null;
          }
          throw error;
        }
      }
      const stamp = dollarMode === "mock" ? "{}" : await approveWithPasskey(approval);
      try {
        return await cashOutApi.approve(draft.send_id, stamp);
      } catch (error) {
        if (error instanceof CashOutError && error.status === 410) {
          stale.current = true;
          throw new Error("That took too long, so nothing moved. Confirm again.");
        }
        throw error;
      }
    },
    onSuccess: async (result) => {
      if (!result) return;
      if (result.state === "failed") return;
      await queryClient.invalidateQueries({ queryKey: dollarKeys.balance });
      await queryClient.invalidateQueries({ queryKey: dollarKeys.activity });
      onApproved(draft);
    },
  });
  const failed = approve.data?.state === "failed";
  const fee = Number(draft.fee_usd);
  const total = (Number(draft.usd) + (Number.isFinite(fee) ? fee : 0)).toFixed(2);

  return (
    <div className="stack">
      <Heading title="Check and confirm" />
      <dl className="kv" style={{ margin: 0 }}>
        <div>
          <dt>To</dt>
          <dd>
            {draft.to_name}, {target.institution}
          </dd>
        </div>
        <div>
          <dt>You send</dt>
          <dd className="num">{dollars(draft.usd)}</dd>
        </div>
        <div>
          <dt>Fee</dt>
          <dd className="num">{fee > 0 ? dollars(draft.fee_usd) : "Free"}</dd>
        </div>
        {fee > 0 && (
          <div>
            <dt>Leaves your balance</dt>
            <dd className="num">{dollars(total)}</dd>
          </div>
        )}
        <div>
          <dt>They get</dt>
          <dd className="num">
            <b>{local(draft.receive.amount, draft.receive.currency)}</b>
          </dd>
        </div>
        <div>
          <dt>Arrives</dt>
          <dd>Usually in minutes</dd>
        </div>
      </dl>
      {failed && <Notice tone="bad">It didn&apos;t go through, so nothing moved. Try again.</Notice>}
      {approve.isError && <Notice tone="bad">{approve.error.message}</Notice>}
      <button
        type="button"
        className="btn ink lg block"
        disabled={approve.isPending}
        onClick={() => approve.mutate()}
      >
        <Icon name="finger" size={18} />
        Confirm with your passkey
      </button>
    </div>
  );
}

export function rememberCashOut(cashOutId: string, target: { name: string; institution: string }) {
  try {
    sessionStorage.setItem(`fliq.cash-out.${cashOutId}`, JSON.stringify(target));
  } catch {
    // Private windows can refuse storage; the tracker then reads without the name.
  }
}

export function CashOutFlow() {
  const router = useRouter();
  const balance = useDollarBalance();
  const [step, setStep] = useState<Step>("where");
  const [country, setCountry] = useState<CashOutCountry | null>(null);
  const [method, setMethod] = useState<Method | null>(null);
  const [institution, setInstitution] = useState<CashOutInstitution | null>(null);
  const [target, setTarget] = useState<Target | null>(null);
  const [usd, setUsd] = useState("");
  const [draft, setDraft] = useState<{ value: CashOutDraft; at: number; note?: string } | null>(null);
  const [done, setDone] = useState<CashOutDraft | null>(null);
  const institutions = useQuery({
    queryKey: cashOutKeys.institutions(country?.code ?? ""),
    queryFn: () => cashOutApi.institutions(country!.code),
    enabled: !!country,
    staleTime: 3_600_000,
  });
  const options = institutions.data ?? [];
  const types = new Set(options.map((item) => item.type));
  const bothKinds = types.has("bank") && types.has("mobile_money");
  // Where the country has only one kind, the bank-or-mobile-money screen is skipped.
  const onlyKind = institutions.data && !bothKinds ? (institutions.data[0]?.type ?? null) : null;
  const shownMethod = method ?? onlyKind;
  const shown: Step = step === "method" && onlyKind ? "institution" : step;
  const listed = shownMethod ? options.filter((item) => item.type === shownMethod) : options;

  const available = balance.data ? Number(balance.data.usd) : null;

  if (done) {
    return (
      <div className="page">
        <section className="card pad stack" style={{ alignItems: "flex-start" }}>
          <Icon name="check" size={28} />
          <h1 style={{ margin: 0 }}>On its way to {done.to_name}</h1>
          <p className="muted" style={{ margin: 0 }}>
            {local(done.receive.amount, done.receive.currency)} usually lands in minutes.
          </p>
          <Link className="btn ink lg" href="/wallet">
            Done
          </Link>
        </section>
      </div>
    );
  }

  const back: Partial<Record<Step, () => void>> = {
    country: () => setStep("where"),
    method: () => setStep("country"),
    institution: () => setStep(bothKinds ? "method" : "country"),
    number: () => setStep("institution"),
    amount: () => setStep("where"),
    review: () => {
      setDraft(null);
      setStep("amount");
    },
  };

  return (
    <div className="page">
      <div className="head">
        <div>
          <h1>Cash out</h1>
          {available != null && <p className="num">You have {dollars(available)}</p>}
        </div>
      </div>
      <section className="card pad stack" style={{ maxWidth: 560, width: "100%" }}>
        {back[shown] && <Back onClick={back[shown]!} />}
        {shown === "where" && (
          <Where
            onPick={(picked) => {
              setTarget(picked);
              setStep("amount");
            }}
            onNew={() => setStep("country")}
          />
        )}
        {shown === "country" && (
          <CountryStep
            onPick={(picked) => {
              setCountry(picked);
              setMethod(null);
              setInstitution(null);
              setStep("method");
            }}
          />
        )}
        {shown === "method" && country && (
          <>
            {institutions.isPending && <Notice icon="spin">Finding banks in {country.name}</Notice>}
            {institutions.isError && <Notice tone="bad">{institutions.error.message}</Notice>}
            {institutions.isSuccess && options.length === 0 && (
              <Notice tone="warn">fliq can&apos;t pay out to {country.name} right now. Try again later.</Notice>
            )}
            {bothKinds && (
              <MethodStep
                country={country}
                onPick={(picked) => {
                  setMethod(picked);
                  setStep("institution");
                }}
              />
            )}
          </>
        )}
        {shown === "institution" && shownMethod && (
          <InstitutionStep
            options={listed}
            method={shownMethod}
            onPick={(picked) => {
              setInstitution(picked);
              setStep("number");
            }}
          />
        )}
        {shown === "number" && country && institution && (
          <NumberStep
            key={institution.code}
            country={country}
            institution={institution}
            onSaved={(saved) => {
              setTarget(saved);
              setStep("amount");
            }}
          />
        )}
        {shown === "amount" && target && (
          <AmountStep
            target={target}
            usd={usd}
            setUsd={setUsd}
            onDrafted={(value) => {
              setDraft({ value, at: Date.now() });
              setStep("review");
            }}
          />
        )}
        {shown === "review" && target && draft && (
          <>
            {draft.note && <Notice tone="warn">{draft.note}</Notice>}
            <ReviewStep
              key={draft.value.send_id}
              target={target}
              draft={draft.value}
              draftedAt={draft.at}
              onRedraft={(value, note) => setDraft({ value, at: Date.now(), note })}
              onApproved={(approved) => {
                if (!approved.cash_out_id) return setDone(approved);
                rememberCashOut(approved.cash_out_id, { name: approved.to_name, institution: target.institution });
                router.push(`/wallet/cash-out/${encodeURIComponent(approved.cash_out_id)}`);
              }}
            />
          </>
        )}
      </section>
    </div>
  );
}
