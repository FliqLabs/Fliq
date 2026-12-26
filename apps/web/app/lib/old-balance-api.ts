import { signAndRelay } from "./device-signer";
import { dollarApi } from "./dollar-api";
import { dollarMode } from "./dollar-flag";
import type { User } from "./fliq-api";
import { toTokenUnits } from "./money";
import { stepAction } from "./near-delegate";
import { moveOldBalance, type MoveDeps, type MoveResult, type OldFunds } from "./old-balance";
import { walletApi } from "./wallet-api";

export type OldBalanceApi = {
  funds(): Promise<OldFunds>;
  minimum(): Promise<bigint | null>;
  move(user: User): Promise<MoveResult>;
};

async function funds(): Promise<OldFunds> {
  const [vault, inbox] = await Promise.all([walletApi.vault(), walletApi.nearInbox()]);
  return {
    vault: toTokenUnits(vault.available),
    loose: toTokenUnits(inbox.usdc),
    contract: inbox.usdc_contract,
  };
}

async function minimum() {
  const { networks } = await walletApi.sendNetworks();
  const route = networks.find((item) => item.chain === "solana" && item.token === "usdc" && item.available);
  return route ? toTokenUnits(route.minimum) : null;
}

async function call(user: User, contract: string, method: string, args: Record<string, unknown>, gas: string) {
  await signAndRelay(user, (signer) =>
    stepAction(signer, {
      kind: "function_call",
      receiver_id: contract,
      method_name: method,
      args,
      gas,
      deposit: "1",
      public_key: null,
    }),
  );
}

function depsFor(user: User): MoveDeps {
  return {
    funds,
    minimum,
    limitLeft: async () => {
      const { remaining } = await walletApi.limits();
      return remaining === null ? null : toTokenUnits(remaining);
    },
    quote: async (usd) => {
      const wallet = await dollarApi.wallet();
      if (!wallet) throw new Error("Set up your dollar account first.");
      return walletApi.createSend({ chain: "solana", address: wallet.address, amount: usd }, crypto.randomUUID());
    },
    withdraw: (units) => {
      if (!user.vault) throw new Error("This account has no old balance.");
      return call(user, user.vault, "withdraw", { amount: units.toString() }, "90000000000000");
    },
    transfer: (contract, to, units) =>
      call(
        user,
        contract,
        "ft_transfer",
        { receiver_id: to, amount: units.toString(), memo: "fliq" },
        "20000000000000",
      ),
    status: walletApi.send,
  };
}

const live: OldBalanceApi = { funds, minimum, move: (user) => moveOldBalance(depsFor(user)) };

function mock(): OldBalanceApi {
  let vault = toTokenUnits("10.00");
  return {
    funds: async () => ({ vault, loose: 0n, contract: "demo" }),
    minimum: async () => toTokenUnits("1.00"),
    move: async () => {
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      vault = 0n;
      return { state: "done", usd: "9.97" };
    },
  };
}

export const oldBalanceApi: OldBalanceApi = dollarMode === "mock" ? mock() : live;
