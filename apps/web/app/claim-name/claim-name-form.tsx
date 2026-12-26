"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { ApiError, fliqApi, type User } from "../lib/fliq-api";
import { labelPasskey, signInWithPasskey } from "../auth/passkey";
import { signUpKey } from "../lib/device-signer";
import { SignInForm } from "../sign-in/sign-in-form";
import { claimName, type ClaimReply } from "./claim";
import { InviterStep } from "./inviter-step";
import { loadNearKey, saveNearKey } from "./near-key";

type Availability = { name: string; available: boolean; reason: string | null };

class NameTakenError extends Error {}

function sendClaim(name: string, publicKey: string, idempotencyKey: string) {
  return fliqApi<ClaimReply>("me/name", {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ name, public_key: publicKey }),
  });
}

function claimFor(user: User, name: string) {
  return claimName(
    {
      load: () => loadNearKey(user.user_id),
      newKey: () => signUpKey(user),
      save: saveNearKey,
      send: sendClaim,
      wait: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
    },
    user.user_id,
    name,
  );
}

/** A 409 means someone else has the name, or this account already got one, for example on the iPhone. */
async function claimOrExplain(user: User, name: string) {
  try {
    return await claimFor(user, name);
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 409) throw error;
    const latest = await fliqApi<User>("me");
    if (latest.near_account) return latest;
    const key = await loadNearKey(user.user_id);
    if (key) await saveNearKey({ ...key, claim: undefined });
    throw new NameTakenError(`@${name} was just taken. Pick another name.`);
  }
}

function claimProblem(error: Error) {
  if (error instanceof ApiError && error.status >= 500)
    return "We couldn't finish setting up your account. Try again in a moment.";
  return error.message;
}

function nameHint(availability: Availability) {
  const handle = `@${availability.name.split(".")[0]}`;
  if (availability.available) return `${handle} is yours to take`;
  if (availability.reason === "taken") return `${handle} is taken`;
  return `${handle} can't be used`;
}

export function ClaimNameForm() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [typedName, setTypedName] = useState<string | null>(null);
  // Set once the name is claimed: the next step asks who invited them, then goes to the wallet.
  const [askInviter, setAskInviter] = useState(false);

  const account = useQuery({ queryKey: ["me"], queryFn: () => fliqApi<User>("me") });
  const unfinished = useQuery({
    queryKey: ["unfinished-claim", account.data?.user_id],
    queryFn: async () => (await loadNearKey(account.data!.user_id))?.claim?.name ?? null,
    enabled: account.isSuccess && !account.data.near_account,
    retry: false,
  });

  const name = typedName ?? unfinished.data ?? "";
  const label = name.trim().toLowerCase();
  const valid = /^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/.test(label) && !label.includes("--");
  // A claim that was cut off may already hold the name, so it is sent again without asking if the name is free.
  const resuming = Boolean(unfinished.data) && label === unfinished.data;
  const availability = useQuery({
    queryKey: ["name", label],
    queryFn: () => fliqApi<Availability>(`names/${encodeURIComponent(label)}`),
    enabled: valid && unfinished.isSuccess && !resuming && !askInviter,
  });

  const claim = useMutation({
    mutationFn: ({ user, name }: { user: User; name: string }) => claimOrExplain(user, name),
    onSuccess: (user) => {
      if (!user) return;
      setAskInviter(true);
      queryClient.setQueryData(["me"], user);
      labelPasskey(user);
    },
    onError: (error, { name }) => {
      if (error instanceof NameTakenError) void queryClient.invalidateQueries({ queryKey: ["name", name] });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["unfinished-claim"] }),
  });
  const switchAccount = useMutation({
    mutationFn: async () => {
      await fliqApi<void>("auth/logout", { method: "POST" });
      return signInWithPasskey("login");
    },
    onSuccess: (user) => {
      queryClient.clear();
      queryClient.setQueryData(["me"], user);
      labelPasskey(user);
      // This page still watches the account that was just cleared, until it asks again.
      void account.refetch();
    },
    onError: () => queryClient.invalidateQueries({ queryKey: ["me"] }),
  });

  const alreadyNamed = Boolean(account.data?.near_account) && !askInviter;
  useEffect(() => {
    if (alreadyNamed) router.replace("/wallet");
  }, [alreadyNamed, router]);

  if (askInviter) {
    return <InviterStep onDone={() => router.replace("/wallet")} />;
  }

  if (account.error instanceof ApiError && account.error.status === 401) {
    return <SignInForm intent="get-started" onSignedIn={() => void account.refetch()} />;
  }
  if (account.isError || unfinished.isError) {
    return (
      <p role="alert" className="text-sm text-red-600">
        {account.error?.message ?? unfinished.error?.message}
      </p>
    );
  }
  if (account.isPending || alreadyNamed || unfinished.isPending) {
    return <p className="text-sm text-zinc-500">Checking your account…</p>;
  }

  const user = account.data;
  const ready = valid && (resuming || Boolean(availability.data?.available));

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (ready && !claim.isPending) claim.mutate({ user, name: label });
  }

  return (
    <>
      <h1 className="text-3xl font-bold tracking-tight">Pick your name</h1>
      <p className="mt-2 text-sm text-zinc-500">People use it to send you money.</p>
      <form onSubmit={submit} className="mt-7 flex flex-col">
        <label htmlFor="fliq-name" className="text-xs font-medium">
          Your fliq name
        </label>
        <div className="mt-2 flex min-h-12 items-center rounded-lg border border-zinc-200 px-4 focus-within:border-zinc-600">
          <span aria-hidden="true" className="text-sm text-zinc-400">
            @
          </span>
          <input
            id="fliq-name"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            required
            disabled={claim.isPending}
            value={name}
            onChange={(event) => {
              claim.reset();
              setTypedName(event.target.value);
            }}
            placeholder="yourname"
            className="min-h-11 w-full bg-transparent pl-1 text-sm outline-none"
          />
        </div>
        <div className="mt-2 min-h-5 text-xs" aria-live="polite">
          {claim.isError ? (
            <p role="alert" className="text-red-600">
              {claimProblem(claim.error)}
            </p>
          ) : claim.isSuccess ? (
            <p className="text-zinc-600">Your account is still being set up. Try again in a moment.</p>
          ) : name && !valid ? (
            <p className="text-zinc-500">Use 3 to 32 lowercase letters, numbers or single hyphens.</p>
          ) : resuming ? (
            <p className="text-zinc-600">You started setting up this name. Continue to finish.</p>
          ) : availability.isError ? (
            <p className="text-red-600">{availability.error.message}</p>
          ) : availability.data ? (
            <p className={availability.data.available ? "text-emerald-700" : "text-red-600"}>
              {nameHint(availability.data)}
            </p>
          ) : null}
        </div>
        <button
          type="submit"
          disabled={!ready || claim.isPending}
          className="mt-4 min-h-12 rounded-lg bg-zinc-950 px-5 text-sm font-semibold text-white disabled:opacity-50"
        >
          {claim.isPending ? "Setting up your account…" : "Continue"}
        </button>
      </form>
      <p className="mt-4 text-xs text-zinc-500">
        Only your passkey can send your money, so keep it on a device you trust.
      </p>
      <div className="mt-8 rounded-lg border border-zinc-200 p-4">
        <p className="text-sm font-medium">Already have a fliq name on your phone?</p>
        <p className="mt-1 text-xs text-zinc-500">
          You are signed in to a new, empty account. Sign in with the passkey you saved in the app instead.
        </p>
        <button
          type="button"
          disabled={switchAccount.isPending}
          onClick={() => switchAccount.mutate()}
          className="mt-3 min-h-11 w-full rounded-lg border border-zinc-300 px-4 text-sm font-semibold disabled:opacity-60"
        >
          {switchAccount.isPending ? "Waiting for passkey…" : "Sign in with that passkey"}
        </button>
        {switchAccount.isError && (
          <p role="alert" className="mt-2 text-sm text-red-600">
            {switchAccount.error.message}
          </p>
        )}
      </div>
    </>
  );
}
