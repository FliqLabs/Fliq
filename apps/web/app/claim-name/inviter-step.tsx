"use client";

/* eslint-disable @next/next/no-img-element -- a small fixed avatar from the API */

import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { forgetInvite, rememberedInvite } from "../lib/invite-code";
import {
  inviterProblem,
  referralsApi,
  shownName,
  useInviterLookup,
  type ReferralPerson,
} from "../lib/referrals-api";

function InviterAvatar({ person }: { person: ReferralPerson }) {
  const name = shownName(person);
  if (person.photo_url) return <img src={person.photo_url} alt="" className="size-7 rounded-full object-cover" />;
  return (
    <span className="grid size-7 place-items-center rounded-full bg-emerald-600 text-xs font-semibold text-white">
      {name.replace(/^@/, "").charAt(0).toUpperCase()}
    </span>
  );
}

/** After the name: who invited you. Filled in from an invite link opened here, or from a tap on this network. */
export function InviterStep({ onDone }: { onDone: () => void }) {
  // Shown only after a claim in this browser, never on the server, so storage can be read straight away.
  const [text, setText] = useState(() => rememberedInvite() ?? "");
  const typed = useRef(false);
  const check = useInviterLookup(text);

  useEffect(() => {
    if (rememberedInvite()) return;
    let live = true;
    referralsApi
      .match()
      .then(({ code }) => {
        // Never write over what the person has started typing.
        if (live && code && !typed.current) setText(code);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  const save = useMutation({
    mutationFn: (code: string) => referralsApi.setInviter(code),
    onSuccess: () => {
      forgetInvite();
      onDone();
    },
  });

  function skip() {
    forgetInvite();
    onDone();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (check.state !== "found" || save.isPending) return;
    save.mutate(check.code);
  }

  return (
    <>
      <div className="flex items-start justify-between gap-4">
        <h1 className="text-3xl font-bold tracking-tight">Did a friend invite you?</h1>
        <button type="button" onClick={skip} className="mt-1.5 shrink-0 text-sm font-semibold underline">
          Skip
        </button>
      </div>
      <p className="mt-2 text-sm text-zinc-500">
        Add their fliq name and you both get points once you start using fliq.
      </p>
      <form onSubmit={submit} className="mt-7 flex flex-col">
        <label htmlFor="inviter" className="text-xs font-medium">
          Their fliq name or invite link
        </label>
        <div className="mt-2 flex min-h-12 items-center rounded-lg border border-zinc-200 px-4 focus-within:border-zinc-600">
          <span aria-hidden="true" className="text-sm text-zinc-400">
            @
          </span>
          <input
            id="inviter"
            value={text}
            onChange={(event) => {
              typed.current = true;
              save.reset();
              setText(event.target.value);
            }}
            placeholder="friend"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
            className="min-h-11 w-full bg-transparent pl-1 text-sm outline-none"
          />
        </div>
        <div className="mt-3 min-h-8" aria-live="polite">
          {save.isError ? (
            <p role="alert" className="text-sm text-red-600">
              {inviterProblem(save.error)}
            </p>
          ) : check.state === "found" ? (
            <p className="inline-flex items-center gap-2 rounded-full bg-emerald-50 py-0.5 pl-0.5 pr-3 text-sm font-semibold text-emerald-700">
              <InviterAvatar person={check.inviter} />
              {shownName(check.inviter)} invited you
            </p>
          ) : check.state === "unknown" ? (
            <p className="text-sm text-red-600">No one on fliq has that name</p>
          ) : check.state === "unreachable" ? (
            <p className="text-sm text-amber-700">Can&apos;t check right now</p>
          ) : check.state === "invalid" ? (
            <p className="text-sm text-zinc-500">Use their fliq name, like @frank, or the link they sent.</p>
          ) : null}
        </div>
        <button
          type="submit"
          disabled={check.state !== "found" || save.isPending}
          className="mt-4 min-h-12 rounded-lg bg-zinc-950 px-5 text-sm font-semibold text-white disabled:opacity-50"
        >
          {save.isPending ? "Saving…" : "Continue"}
        </button>
      </form>
      <p className="mt-4 text-xs text-zinc-500">You can also add it later from Invite friends, in your first week.</p>
    </>
  );
}
