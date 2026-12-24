"use client";

import { useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Icon } from "../../components/app/icons";
import { Notice } from "../../components/app/ui";
import { dollarApi } from "../../lib/dollar-api";
import { dollarMode } from "../../lib/dollar-flag";
import { ApiError } from "../../lib/fliq-api";
import { makeWalletPasskey } from "../../lib/dollar-passkey";
import { ApprovalCancelled } from "../../lib/passkey-stamp";
import { useDollarWallet } from "./queries";

// Accounts made on the iPhone already have their dollar account, so the screens show at once. Only an account
// without one (GET /money/wallet answers 404) is asked to set it up first, as the iPhone does.
export function DollarWalletGate({ children }: { children: ReactNode }) {
  const wallet = useDollarWallet();
  if (wallet.data === null) return <DollarSetup />;
  return <>{children}</>;
}

function DollarSetup() {
  const queryClient = useQueryClient();
  const [cancelled, setCancelled] = useState(false);
  const setup = useMutation({
    mutationFn: async () => {
      setCancelled(false);
      const { challenge_id, options } = await dollarApi.walletOptions();
      const credential = dollarMode === "mock" ? {} : await makeWalletPasskey(options);
      return dollarApi.createWallet(challenge_id, credential);
    },
    onError: (error) => {
      if (error instanceof ApprovalCancelled) setCancelled(true);
      // Set up already, for example on the iPhone a moment ago.
      if (error instanceof ApiError && error.status === 409)
        void queryClient.invalidateQueries({ queryKey: ["dollar"] });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["dollar"] }),
  });
  const problem =
    setup.isError && !cancelled && !(setup.error instanceof ApiError && setup.error.status === 409)
      ? setup.error.message
      : null;

  return (
    <div className="page" style={{ maxWidth: 560 }}>
      <section className="card pad stack" style={{ alignItems: "flex-start" }}>
        <Icon name="shield" size={28} />
        <h1 style={{ margin: 0 }}>Set up your dollar account</h1>
        <p className="muted" style={{ margin: 0 }}>
          Your money is kept in dollars, and only your passkey can send it. Make the passkey now with Face ID, Touch
          ID or your phone. From then on you sign in with it too.
        </p>
        {problem && <Notice tone="bad">{problem}</Notice>}
        <button
          type="button"
          className="btn ink lg block"
          disabled={setup.isPending}
          onClick={() => setup.mutate()}
        >
          <Icon name="finger" size={18} />
          {setup.isPending ? "Setting up" : "Set up with passkey"}
        </button>
      </section>
    </div>
  );
}
