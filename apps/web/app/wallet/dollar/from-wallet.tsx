"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Icon } from "../../components/app/icons";
import { QrCode } from "../../components/app/qr-code";
import { Logo, Notice, useCopy } from "../../components/app/ui";
import { chain, tokenLogo } from "../../lib/assets";
import { addressRetired } from "../../lib/deposit-address";
import { dollarApi } from "../../lib/dollar-api";
import { dollars } from "../../lib/dollar-words";
import { otherNetworks } from "../../lib/receive";
import { receiveApi } from "../../lib/receive-api";
import type { DepositSource, VaultDeposit } from "../../lib/wallet-api";
import { dollarKeys } from "./queries";
import { useNow } from "./use-now";

const POLL_MS = 5_000;
const SETTLED = new Set(["landed", "refunded", "failed"]);

type Coin = Pick<DepositSource, "token" | "chain" | "eta_seconds">;
const OWN: Coin = { token: "usdc", chain: "solana", eta_seconds: 30 };

const coinName = (coin: Coin) => `${coin.token.toUpperCase()} on ${chain(coin.chain).name}`;
const about = (seconds: number) =>
  seconds >= 90 ? `about ${Math.round(seconds / 60)} minutes` : `about ${seconds} seconds`;

function CoinRow({ coin, chosen, onPick }: { coin: Coin; chosen: boolean; onPick: () => void }) {
  return (
    <button type="button" className="row" aria-pressed={chosen} onClick={onPick}>
      <Logo src={tokenLogo(coin.token)} badge={chain(coin.chain).logo} />
      <div className="t">
        <b>{coinName(coin)}</b>
        <span>Arrives in {about(coin.eta_seconds)}</span>
      </div>
      {chosen && <Icon name="check" size={16} />}
    </button>
  );
}

function SendTo({ coin, address, memo, minimum, fee }: { coin: Coin; address: string; memo?: string | null; minimum?: string; fee?: string }) {
  const copy = useCopy();
  return (
    <>
      <QrCode value={address} label={`Address for ${coinName(coin)}`} />
      <div className="field">
        <span className="flabel">Your {chain(coin.chain).name} address</span>
        <div className="addr">
          <span>{address}</span>
        </div>
      </div>
      {memo && (
        <div className="field">
          <span className="flabel">Memo, required</span>
          <div className="addr">
            <span>{memo}</span>
            <button type="button" className="iconbtn" aria-label="Copy memo" onClick={() => copy(memo, "Memo copied")}>
              <Icon name="copy" size={16} />
            </button>
          </div>
        </div>
      )}
      <dl className="kv" style={{ margin: 0 }}>
        <div>
          <dt>Minimum</dt>
          <dd>{minimum ? `${minimum} ${coin.token.toUpperCase()}` : "None"}</dd>
        </div>
        <div>
          <dt>Fee</dt>
          <dd>{Number(fee ?? 0) > 0 ? `About ${dollars(fee!)}` : "None"}</dd>
        </div>
        <div>
          <dt>Arrives in</dt>
          <dd>{about(coin.eta_seconds)}</dd>
        </div>
      </dl>
      <button type="button" className="btn ink lg block" onClick={() => copy(address, "Address copied")}>
        <Icon name="copy" size={18} />
        Copy address
      </button>
    </>
  );
}

function OwnAddress() {
  const wallet = useQuery({
    queryKey: dollarKeys.wallet,
    queryFn: dollarApi.wallet,
    refetchInterval: (query) => (query.state.data?.can_receive === false ? POLL_MS : false),
  });
  if (wallet.isError) return <Notice tone="bad">We couldn&apos;t load your address. Try again in a moment.</Notice>;
  if (!wallet.data) return <Notice icon="spin">Loading your address</Notice>;
  if (!wallet.data.can_receive) return <Notice icon="spin">Getting your account ready. This takes about a minute.</Notice>;
  return (
    <>
      <SendTo coin={OWN} address={wallet.data.address} />
      <Notice tone="warn">Only send USDC on Solana to this address. Anything else can be lost.</Notice>
    </>
  );
}

function progressOf(deposit: VaultDeposit): { tone?: "good" | "warn"; icon: "check" | "spin" | "info"; text: string } {
  switch (deposit.state) {
    case "landed":
      return { tone: "good", icon: "check", text: `${dollars(deposit.landed ?? deposit.lands)} was added to your balance.` };
    case "seen":
    case "bridging":
      return { icon: "spin", text: `Your money is arriving. It takes ${about(deposit.eta_seconds)}.` };
    case "underpaid":
      return { tone: "warn", icon: "info", text: "Less than the minimum arrived, so it can't be added. Contact support to get it back." };
    case "refunded":
    case "failed":
      return { tone: "warn", icon: "info", text: "It couldn't be added to your balance. Contact support to get it back." };
    default:
      return { icon: "info", text: "This address has closed. Don't send to it." };
  }
}

function Reserved({ first, renewing, onRenew }: { first: VaultDeposit; renewing: boolean; onRenew: () => void }) {
  const queryClient = useQueryClient();
  const watched = useQuery({
    queryKey: ["dollar", "deposit", first.deposit_id],
    queryFn: () => receiveApi.deposit(first.deposit_id),
    initialData: first,
    refetchInterval: (query) => (SETTLED.has(query.state.data?.state ?? "") ? false : POLL_MS),
  });
  const deposit = watched.data;
  const landed = deposit.state === "landed";
  const waiting = !addressRetired(deposit);
  const now = useNow(waiting);
  const left = Date.parse(deposit.reserved_until) - now;

  useEffect(() => {
    if (!landed) return;
    void queryClient.invalidateQueries({ queryKey: dollarKeys.balance });
    void queryClient.invalidateQueries({ queryKey: dollarKeys.activity });
  }, [landed, queryClient]);

  if (waiting && left > 0) {
    const minutes = Math.ceil(left / 60_000);
    return (
      <>
        <SendTo coin={deposit} address={deposit.address} memo={deposit.memo} minimum={deposit.minimum} fee={deposit.fee} />
        <Notice tone="warn">
          <b>Send once, within {minutes === 1 ? "1 minute" : `${minutes} minutes`}.</b> A second transfer to this address is
          lost. Only send {coinName(deposit)}.
        </Notice>
        <Notice icon="spin">Waiting for your money</Notice>
      </>
    );
  }
  const progress = progressOf(deposit);
  return (
    <>
      <Notice tone={progress.tone} icon={progress.icon}>
        {progress.text}
      </Notice>
      <button type="button" className="btn line lg block" disabled={renewing} onClick={onRenew}>
        {renewing ? "Getting a new address" : "Get a new address"}
      </button>
    </>
  );
}

export function FromWallet() {
  const sources = useQuery({ queryKey: ["dollar", "deposit-sources"], queryFn: receiveApi.sources, staleTime: 60_000 });
  const [picked, setPicked] = useState<DepositSource | null>(null);
  const [choosing, setChoosing] = useState(false);
  const reserve = useMutation({ mutationFn: receiveApi.reserve });
  const coin = picked ?? OWN;

  function pick(source: DepositSource | null) {
    setPicked(source);
    setChoosing(false);
    if (source) reserve.mutate(source);
    else reserve.reset();
  }

  if (choosing)
    return (
      <section className="card">
        <div className="card-h">
          <h2>What are you sending?</h2>
        </div>
        <div className="rows">
          <CoinRow coin={OWN} chosen={!picked} onPick={() => pick(null)} />
          {otherNetworks(sources.data ?? []).map((source) => (
            <CoinRow
              key={coinName(source)}
              coin={source}
              chosen={coinName(source) === coinName(coin)}
              onPick={() => pick(source)}
            />
          ))}
        </div>
        {sources.isPending && <Notice icon="spin">Loading more networks</Notice>}
        {sources.isError && <Notice tone="bad">We couldn&apos;t load the other networks. Try again in a moment.</Notice>}
      </section>
    );

  return (
    <section className="card pad stack">
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <Logo src={tokenLogo(coin.token)} badge={chain(coin.chain).logo} />
        <b style={{ flex: 1 }}>{coinName(coin)}</b>
        <button type="button" className="btn line sm" onClick={() => setChoosing(true)}>
          Change
        </button>
      </div>
      {!picked ? (
        <OwnAddress />
      ) : reserve.data ? (
        <Reserved
          key={reserve.data.deposit_id}
          first={reserve.data}
          renewing={reserve.isPending}
          onRenew={() => reserve.mutate(picked)}
        />
      ) : reserve.isError ? (
        <>
          <Notice tone="bad">
            We couldn&apos;t get an address on {chain(picked.chain).name} just now. Try again, or pick another network.
          </Notice>
          <button type="button" className="btn ink lg block" onClick={() => reserve.mutate(picked)}>
            Try again
          </button>
        </>
      ) : (
        <Notice icon="spin">Getting your address</Notice>
      )}
    </section>
  );
}
