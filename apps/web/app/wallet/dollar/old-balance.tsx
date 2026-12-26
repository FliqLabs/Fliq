"use client";

import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Icon } from "../../components/app/icons";
import { Notice } from "../../components/app/ui";
import { NoDeviceKeyError, restoreDeviceKey } from "../../lib/device-signer";
import { CRYPTO_WORDS, dollars } from "../../lib/dollar-words";
import { ApiError, type User } from "../../lib/fliq-api";
import { movableUnits, usdOf } from "../../lib/old-balance";
import { oldBalanceApi } from "../../lib/old-balance-api";
import { useMe } from "../../lib/wallet-queries";
import { dollarKeys } from "./queries";

const REFRESH_MS = 60_000;

function useOldBalance(enabled: boolean) {
  return useQuery({
    queryKey: dollarKeys.oldBalance,
    queryFn: async () => {
      const units = movableUnits(await oldBalanceApi.funds());
      if (units === 0n) return null;
      const minimum = await oldBalanceApi.minimum();
      return minimum !== null && units < minimum ? null : usdOf(units);
    },
    enabled,
    refetchInterval: REFRESH_MS,
    retry: false,
  });
}

function problemOf(error: Error) {
  if (error instanceof ApiError && error.status === 409)
    return "This money is already moving, or was moved before. If it isn't in your balance in a few minutes, contact support.";
  if (CRYPTO_WORDS.test(error.message) || error instanceof TypeError)
    return "We couldn't finish moving it. Your money is safe. Try again in a minute.";
  return error.message;
}

function RecoveryForm({ user, onReady }: { user: User; onReady: () => void }) {
  const [code, setCode] = useState("");
  const restore = useMutation({ mutationFn: () => restoreDeviceKey(user, code), onSuccess: onReady });
  function submit(event: FormEvent) {
    event.preventDefault();
    if (code.trim()) restore.mutate();
  }
  return (
    <form className="stack" onSubmit={submit}>
      <Notice>
        This browser can&apos;t open your old balance. Move it from the phone or browser you used before, or enter the
        recovery code you saved when you joined.
      </Notice>
      <div className="field">
        <label htmlFor="old-balance-code">Recovery code</label>
        <input
          className="inp"
          id="old-balance-code"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder="fliq-…"
          value={code}
          onChange={(event) => setCode(event.target.value)}
        />
      </div>
      {restore.isError && <Notice tone="bad">{problemOf(restore.error)}</Notice>}
      <button type="submit" className="btn ink lg block" disabled={!code.trim() || restore.isPending}>
        {restore.isPending ? "Checking" : "Continue"}
      </button>
    </form>
  );
}

export function OldBalanceCard() {
  const me = useMe();
  const user = me.data;
  const queryClient = useQueryClient();
  const balance = useOldBalance(Boolean(user?.near_account));
  const move = useMutation({
    mutationFn: oldBalanceApi.move,
    onSettled: () =>
      Promise.all(
        [dollarKeys.oldBalance, dollarKeys.balance, dollarKeys.activity].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      ),
  });

  if (!user) return null;
  if (move.isSuccess) {
    const landed = move.data.state === "done";
    return (
      <section className="card pad stack" aria-label="Old balance">
        <Notice tone="good" icon={landed ? "check" : "clock"}>
          {landed
            ? `${dollars(move.data.usd)} from your old balance is in your balance.`
            : `${dollars(move.data.usd)} is on its way to your balance. You can leave this page.`}
        </Notice>
        <button type="button" className="btn line lg block" onClick={() => move.reset()}>
          Done
        </button>
      </section>
    );
  }
  if (!balance.data && !move.isPending) return null;

  const needsKey = move.error instanceof NoDeviceKeyError;
  return (
    <section className="card pad stack" aria-label="Old balance">
      <div>
        <h2>{balance.data ? `${dollars(balance.data)} in your old balance` : "Moving your old balance"}</h2>
        <p className="muted" style={{ margin: "6px 0 0" }}>
          It&apos;s from before your new dollar account. Move it to use it. A small transfer fee comes out of it.
        </p>
      </div>
      {needsKey ? (
        <RecoveryForm user={user} onReady={() => move.mutate(user)} />
      ) : (
        <>
          {move.isPending && (
            <Notice icon="spin">Moving it. This can take about a minute, so keep this page open.</Notice>
          )}
          {move.isError && <Notice tone="bad">{problemOf(move.error)}</Notice>}
          <button
            type="button"
            className="btn ink lg block"
            disabled={move.isPending}
            onClick={() => move.mutate(user)}
          >
            <Icon name="finger" size={18} />
            {move.isPending ? "Moving" : move.isError ? "Try again" : "Move to my balance"}
          </button>
        </>
      )}
    </section>
  );
}
