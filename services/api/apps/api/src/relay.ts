import { deserialize } from "borsh";
import { SCHEMA } from "near-api-js";
import {
  RelayerClientError,
  verifySignedDelegate,
  type KeyChange,
  type RelayerClient,
  type RelayResponse,
} from "../../../packages/chains/near/index.js";
import { VaultError } from "../../../packages/chains/vault/index.js";
import { newId } from "../../../packages/db/src/ids.js";
import type { Db, Unit } from "./db.js";
import { ApiError, conflict, invalidRequest, notFound } from "./errors.js";
import type { Reply } from "./idempotency.js";
import { holdSpend, releaseSpend, spendRef } from "./limits.js";
import { recordObservedTransfer, recordOutsideSend } from "./people.js";
import { markRequestPaidByTransfer } from "./requests.js";
import { markSendStarted } from "./sends.js";
import { numeric } from "./deposits.js";
import { holdForOwnMove } from "./vault-autopay.js";

type DelegateCall = { receiverId: string; method: string; args: Record<string, unknown> };
// keyChange is true when the delegate adds or removes an access key instead of calling a contract.
type Decoded = { sender: string; call: DelegateCall | null; keyChange: boolean };

function decodeDelegate(signedDelegateBase64: string): Decoded | null {
  try {
    const decoded = deserialize(SCHEMA.SignedDelegate, Buffer.from(signedDelegateBase64, "base64")) as {
      delegateAction?: {
        senderId?: unknown;
        receiverId?: unknown;
        actions?: {
          functionCall?: { methodName?: unknown; args?: Uint8Array };
          addKey?: unknown;
          deleteKey?: unknown;
        }[];
      };
    };
    const action = decoded.delegateAction;
    if (typeof action?.senderId !== "string" || action.senderId.length === 0) return null;
    const call = action.actions?.[0]?.functionCall;
    let args: Record<string, unknown> = {};
    try {
      args = call?.args
        ? (JSON.parse(Buffer.from(call.args).toString("utf8")) as Record<string, unknown>)
        : {};
    } catch {
      args = {};
    }
    return {
      sender: action.senderId,
      call:
        call && typeof call.methodName === "string"
          ? { receiverId: String(action.receiverId), method: call.methodName, args }
          : null,
      keyChange: Boolean(action.actions?.[0]?.addKey ?? action.actions?.[0]?.deleteKey),
    };
  } catch {
    return null;
  }
}

// Who signed the delegate. The relayer checks the signature itself; this only stops a user relaying for someone else.
export function delegateSender(signedDelegateBase64: string): string | null {
  return decodeDelegate(signedDelegateBase64)?.sender ?? null;
}

const REFUSALS = new Set([
  "POLICY_DAILY_CAP",
  "POLICY_PER_PAYOUT_CAP",
  "POLICY_CORRIDOR",
  "POLICY_COOLDOWN",
  "POLICY_EXPIRED",
  "POLICY_REVOKED",
]);

export type RelayContracts = { vault: string; usdc: string };

const UNITS = /^[1-9]\d*$/;
const VAULT_OUT = ["withdraw", "transfer", "payout"];

// USDC the user moves from their own NEAR account into the vault never passes through 1Click, so nothing else
// records it. It shows in Activity as a deposit from NEAR, once per transaction however often the relay is replayed.
// deposit_address is unique per row, so the row is keyed by its transaction rather than by the vault.
async function recordDirectTopUp(tx: Db, userId: string, delegate: Decoded, txHash: string): Promise<void> {
  const amount = String(delegate.call?.args.amount ?? "");
  if (!UNITS.test(amount)) return;
  if (await tx.vaultDeposit.findFirst({ where: { originTx: txHash }, select: { id: true } })) return;
  const units = BigInt(amount);
  const at = new Date();
  await tx.vaultDeposit.create({
    data: {
      id: newId("dep"),
      userId,
      account: delegate.sender,
      token: "usdc",
      chain: "near",
      decimals: 6,
      depositAddress: `near:${txHash}`,
      amountUnits: numeric(units),
      minimumUnits: numeric(units),
      feeMicroUsd: 0n,
      landsUnits: units,
      etaSeconds: 0,
      reservedUntil: at,
      state: "landed",
      receivedUnits: numeric(units),
      landedUnits: units,
      originTx: txHash,
      seenAt: at,
      landedAt: at,
      quote: { source: "direct" },
    },
  });
}

const isDirectTopUp = (call: DelegateCall, contracts: RelayContracts) =>
  call.receiverId === contracts.usdc &&
  call.method === "ft_transfer_call" &&
  call.args.receiver_id === contracts.vault &&
  call.args.msg === "";

// The last step of a send to a NEAR wallet outside fliq. Like a direct top-up, nothing else records it.
const isOutsideSend = (call: DelegateCall, contracts: RelayContracts) =>
  call.receiverId === contracts.usdc && call.method === "ft_transfer";

// A transfer between two vaults is recorded once the chain ran it; an agent payout the vault refused is recorded
// because nothing moved and nothing else would show it.
async function recordOutcome(
  tx: Db,
  userId: string,
  delegate: Decoded,
  result: RelayResponse,
  contracts: RelayContracts,
  requestCode?: string,
): Promise<void> {
  const call = delegate.call;
  if (call && isDirectTopUp(call, contracts)) {
    if (result.status === "succeeded" && result.tx_hash)
      await recordDirectTopUp(tx, userId, delegate, result.tx_hash);
    return;
  }
  if (call && isOutsideSend(call, contracts)) {
    const amount = String(call.args.amount ?? "");
    if (result.status === "succeeded" && result.tx_hash && UNITS.test(amount)) {
      const to = String(call.args.receiver_id);
      // A transfer to a send's deposit address is the start of a send to another network, which Activity shows by
      // its real destination. Recording it as well keeps it in the user's history from the moment it leaves.
      await markSendStarted(tx, userId, to, result.tx_hash);
      await recordOutsideSend(tx, userId, {
        txHash: result.tx_hash,
        from: delegate.sender,
        to,
        amount: BigInt(amount),
      });
    }
    return;
  }
  if (!call || call.receiverId !== contracts.vault) return;
  if (call.method === "transfer" && result.status === "succeeded" && result.tx_hash) {
    const amount = String(call.args.amount ?? "");
    if (!UNITS.test(amount)) return;
    const paid = {
      txHash: result.tx_hash,
      from: delegate.sender,
      to: String(call.args.to_account),
      amount: BigInt(amount),
    };
    await recordObservedTransfer(tx, paid);
    // Paid from a request link inside the app: the request turns paid as the transfer lands, as a deposit would.
    if (requestCode) await markRequestPaidByTransfer(tx, { ...paid, code: requestCode });
    return;
  }
  if (call.method === "payout" && result.status === "succeeded" && result.tx_hash) {
    await tx.paidApiOrder.updateMany({
      where: { orderId: String(call.args.order_id ?? ""), txHash: null },
      data: { txHash: result.tx_hash },
    });
  }
  if (call.method !== "payout" || result.status !== "failed") return;
  const code = VaultError.fromPanic(result.failures.join(" "))?.code;
  if (!code || !REFUSALS.has(code)) return;
  const agent = await tx.agent.findFirst({ where: { id: delegate.sender, userId } });
  if (!agent) return;
  const orderId = String(call.args.order_id ?? "");
  const payout = await tx.payout.findUnique({
    where: { id: orderId },
    select: { amountOutMinor: true, currency: true },
  });
  const paidApiOrder = payout ? null : await tx.paidApiOrder.findUnique({ where: { orderId } });
  await tx.agentRefusal.create({
    data: {
      id: newId("ref"),
      userId,
      agentId: agent.id,
      reason: code,
      amountMinor: payout?.amountOutMinor ?? (paidApiOrder ? 1n : null),
      currency: payout?.currency.toUpperCase() ?? (paidApiOrder ? "USD" : null),
      orderId,
      txHash: result.tx_hash ?? null,
    },
  });
}

const unavailable = () =>
  new ApiError(
    503,
    "chain_unavailable",
    "Sending to NEAR is not available right now. Try again in a moment.",
  );

async function accountOf(unit: Unit, userId: string): Promise<string> {
  const user = await unit((tx) =>
    tx.user.findUnique({ where: { id: userId }, select: { nearAccount: true } }),
  );
  if (!user?.nearAccount) throw notFound("Claim a fliq name to get a NEAR account.");
  return user.nearAccount;
}

const answer = (result: RelayResponse): Reply => ({
  status: result.status === "pending" ? 202 : 200,
  body: result,
});

// The relayer's errors already have the API's error shape, so they go back to the app as they are. An unreachable
// relayer, or one refusing our token, is our fault, not the user's, and reads as unavailable.
function relayerFailure(error: unknown): Reply {
  if (!(error instanceof RelayerClientError)) throw error;
  if (error.status === 0 || error.status === 401) throw unavailable();
  return { status: error.status, body: { error: { code: error.code, message: error.message } } };
}

// What a relayed call takes out of the user's account, for their daily limit: a transfer to another vault, or a send
// from their NEAR account to an outside wallet. Moving money into the vault, or from the vault to the user's own NEAR
// account, leaves nothing. A cash-out is counted when its payout is created, not when it is signed.
function spendOf(call: DelegateCall | null, contracts: RelayContracts): bigint | null {
  if (!call) return null;
  const leaves =
    (call.receiverId === contracts.vault && call.method === "transfer") || isOutsideSend(call, contracts);
  const amount = String(call.args.amount ?? "");
  return leaves && UNITS.test(amount) ? BigInt(amount) : null;
}

// A person who moved to a dollar wallet no longer sees their vault balance, so a vault transfer from an older app
// would land where they cannot see it. It is refused before anything is signed on chain, and the sender is told why.
async function refuseUpgradedRecipient(
  unit: Unit,
  call: DelegateCall | null,
  contracts: RelayContracts,
): Promise<void> {
  if (!call || call.receiverId !== contracts.vault || call.method !== "transfer") return;
  const to = String(call.args.to_account ?? "");
  if (!to) return;
  const upgraded = await unit(async (tx) => {
    const user = await tx.user.findFirst({ where: { nearAccount: to }, select: { id: true } });
    return user ? tx.solanaWallet.findUnique({ where: { userId: user.id }, select: { id: true } }) : null;
  });
  if (upgraded) throw conflict("This person has moved to the new fliq. Move to your dollar wallet on the home screen to pay them.");
}

// Money leaving the vault of someone with a dollar wallet is their old balance. Once fliq has paid it to the wallet it
// cannot be moved a second time; before that, the autopay waits while the user's own move settles.
async function holdOldBalanceMove(
  unit: Unit,
  userId: string,
  call: DelegateCall | null,
  contracts: RelayContracts,
  at: Date,
): Promise<void> {
  if (!call || call.receiverId !== contracts.vault || !VAULT_OUT.includes(call.method)) return;
  const outcome = await holdForOwnMove(unit, userId, at);
  if (outcome === "moved")
    throw conflict("Your old balance has already moved to your dollar wallet. Check your activity.");
  if (outcome === "busy")
    throw conflict("Your old balance is moving to your dollar wallet right now. Check again in a minute.");
}

// Which key a key-change delegate adds or removes. The relayer has already verified it, so a failure to read it here
// only costs the record, never the relay.
function keyChangeOf(signedDelegate: string): KeyChange | null {
  try {
    return verifySignedDelegate(signedDelegate).keyChange ?? null;
  } catch {
    return null;
  }
}

// Kept so the user can be told: a new key on the account is the one change they must never miss.
async function recordKeyChange(
  tx: Db,
  userId: string,
  account: string,
  change: KeyChange,
  txHash: string,
): Promise<void> {
  if (await tx.keyChange.findUnique({ where: { txHash }, select: { id: true } })) return;
  await tx.keyChange.create({
    data: {
      id: newId("kc"),
      userId,
      account,
      kind: change.kind === "delete" ? "delete" : "add",
      publicKey: change.publicKey,
      txHash,
    },
  });
}

// The sender is the user's own account or one of the user's agents, so nobody can relay for someone else.
// An agent calling for itself passes onlySender, so it can relay its own delegates and no one else's.
export async function relayDelegate(
  unit: Unit,
  relayer: RelayerClient | undefined,
  userId: string,
  signedDelegate: string,
  contracts: RelayContracts,
  onlySender?: string,
  now: () => Date = () => new Date(),
  requestCode?: string,
): Promise<Reply> {
  if (
    requestCode !== undefined &&
    (typeof requestCode !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(requestCode))
  ) {
    throw invalidRequest("request_code is not a payment request code.");
  }
  const account = await accountOf(unit, userId);
  const delegate = decodeDelegate(signedDelegate);
  if (!delegate) throw invalidRequest("signed_delegate is not a base64 Borsh SignedDelegate.");
  if (onlySender !== undefined && delegate.sender !== onlySender)
    throw new ApiError(403, "forbidden", "An agent can only relay what it signed itself.");
  const ownAgent =
    delegate.sender === account
      ? null
      : await unit((tx) =>
          tx.agent.findFirst({
            where: { id: delegate.sender, userId, state: { not: "revoked" } },
            select: { id: true },
          }),
        );
  if (delegate.sender !== account && !ownAgent)
    throw new ApiError(
      403,
      "forbidden",
      "The delegate must be signed by your own NEAR account or one of your agents.",
    );
  // Only the user's own account gets a second device or a recovery key. An agent's account keeps the one key it was made with.
  if (delegate.keyChange && delegate.sender !== account)
    throw new ApiError(403, "forbidden", "Only your own account's keys can be changed.");
  if (!relayer) throw unavailable();
  await refuseUpgradedRecipient(unit, delegate.call, contracts);
  await holdOldBalanceMove(unit, userId, delegate.call, contracts, now());
  const spend = spendOf(delegate.call, contracts);
  const ref = spendRef(signedDelegate);
  if (spend !== null) await unit((tx) => holdSpend(tx, userId, ref, spend, now()));
  let result: RelayResponse;
  try {
    result = await relayer.relay(signedDelegate);
  } catch (error) {
    // A relayer that refused the delegate sent nothing. One that could not be reached may still have: keep the hold.
    const refused = error instanceof RelayerClientError && error.status >= 400 && error.status < 500;
    if (spend !== null && refused) await unit((tx) => releaseSpend(tx, ref));
    return relayerFailure(error);
  }
  if (spend !== null && result.status === "failed") await unit((tx) => releaseSpend(tx, ref));
  await unit((tx) => recordOutcome(tx, userId, delegate, result, contracts, requestCode));
  const change =
    delegate.keyChange && result.status === "succeeded" && result.tx_hash
      ? keyChangeOf(signedDelegate)
      : null;
  if (change && result.tx_hash) {
    const txHash = result.tx_hash;
    await unit((tx) => recordKeyChange(tx, userId, account, change, txHash));
  }
  return answer(result);
}

export async function getRelay(
  unit: Unit,
  relayer: RelayerClient | undefined,
  userId: string,
  delegateHash: string,
): Promise<Reply> {
  const account = await accountOf(unit, userId);
  if (!relayer) throw unavailable();
  let result: RelayResponse;
  try {
    result = await relayer.relayStatus(delegateHash);
  } catch (error) {
    if (error instanceof RelayerClientError && error.status === 404) throw notFound("No such relay.");
    return relayerFailure(error);
  }
  if (result.sender_id !== account) throw notFound("No such relay.");
  return { status: 200, body: result };
}
