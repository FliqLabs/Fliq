"use client";

import {
  createNearKey,
  derivePasskeyKey,
  loadNearKey,
  recoverNearKey,
  saveNearKey,
  type StoredNearKey,
} from "../claim-name/near-key";
import { addFullAccessKey, rawPublicKey, submitDelegate, type DelegateAction } from "./near-delegate";
import { findSigningKey } from "./signing-key";
import { walletApi, type User } from "./wallet-api";

const RPC_URL = process.env.NEXT_PUBLIC_NEAR_RPC_URL ?? "https://rpc.mainnet.fastnear.com";

export class NoDeviceKeyError extends Error {
  constructor() {
    super(
      "Your passkey isn't set up to send for this account yet. Send once from the fliq app or a browser that already can, and it works here after that. You can also use your recovery code in Account.",
    );
  }
}

type Key = Pick<StoredNearKey, "publicKey" | "privateKey">;

// The key made from the passkey at the last sign-in. Kept in memory only: the passkey makes it again any time.
let passkeyKey: { userId: string; key: Key } | null = null;
// Every signature for the account goes through here one at a time, so a key change and a payment never race for a nonce.
let queue: Promise<unknown> = Promise.resolve();

function serial<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work, work);
  queue = next.catch(() => undefined);
  return next;
}

/** True when this public key is a full-access key on the account. */
async function isFullAccessKey(account: string, publicKey: string) {
  const response = await fetch(RPC_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: "fliq-web",
      method: "query",
      params: { request_type: "view_access_key", finality: "optimistic", account_id: account, public_key: publicKey },
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error("NEAR is not answering.");
  const body = await response.json();
  const failure = String(body.error?.cause?.name ?? body.result?.error ?? "");
  if (failure) {
    if (failure.includes("UNKNOWN_ACCESS_KEY") || failure.includes("does not exist")) return false;
    throw new Error("NEAR could not read the account.");
  }
  return body.result?.permission === "FullAccess";
}

/**
 * Called after a passkey sign-in that returned a PRF secret. When the key made from the passkey is already on the
 * account and this browser has no key, it becomes this browser's key, so the user can pay with no recovery code.
 */
export async function adoptPasskeyKey(user: User, prf: BufferSource) {
  const key = await derivePasskeyKey(prf);
  passkeyKey = { userId: user.user_id, key };
  if (!user.near_account) return;
  if (await loadNearKey(user.user_id).catch(() => null)) return;
  if (await isFullAccessKey(user.near_account, key.publicKey)) await saveNearKey({ ...key, userId: user.user_id });
}

/** The key a new account starts with: the passkey's own when it made one, so any browser with that passkey can sign. */
export async function signUpKey(user: User): Promise<Key> {
  return passkeyKey?.userId === user.user_id ? passkeyKey.key : createNearKey();
}

/**
 * When this browser holds the account's key and the passkey's key is not on the account yet, adds it once. From then
 * on every browser with the same passkey can sign. Best effort: a failure leaves things as they were.
 */
export function linkPasskeyKey(user: User) {
  const pending = passkeyKey;
  if (!pending || pending.userId !== user.user_id || !user.near_account) return Promise.resolve(false);
  const account = user.near_account;
  return serial(async () => {
    const local = await loadNearKey(user.user_id).catch(() => null);
    if (!local || local.publicKey === pending.key.publicKey) return false;
    if (await isFullAccessKey(account, pending.key.publicKey)) return false;
    await relayWith(account, local, (signer) => addFullAccessKey(signer, rawPublicKey(pending.key.publicKey)));
    return true;
  }).catch(() => false);
}

function relayWith(account: string, key: Key, build: Parameters<typeof submitDelegate>[1], onSubmitted?: Parameters<typeof submitDelegate>[2]) {
  return submitDelegate(
    {
      rpcUrl: RPC_URL,
      sender: account,
      publicKey: key.publicKey,
      sign: async (message) => new Uint8Array(await crypto.subtle.sign("Ed25519", key.privateKey, new Uint8Array(message))),
      relay: walletApi.relay,
      relayStatus: walletApi.relayStatus,
    },
    build,
    onSubmitted,
  );
}

/** True when this browser holds the key the user's NEAR account trusts, so it can sign vault calls. */
export async function hasDeviceKey(user: User) {
  if (!user.near_account) return false;
  return Boolean(await loadNearKey(user.user_id).catch(() => null));
}

/** Makes the key in the user's recovery code this browser's key, once the account confirms it is one of its own. */
export async function restoreDeviceKey(user: User, recoveryCode: string) {
  const key = await recoverNearKey(recoveryCode);
  if (!user.near_account || !(await isFullAccessKey(user.near_account, key.publicKey)))
    throw new Error("This recovery code belongs to another account.");
  await saveNearKey({ ...key, userId: user.user_id });
}

/**
 * Shows the passkey prompt when this browser has no key, and returns the key the passkey makes. It is a passkey
 * sign-in, the same one the send screen uses, so its PRF secret never leaves the browser. Null for an account with no
 * passkey, a browser without passkeys, a passkey without PRF, or a passkey for another account.
 */
async function askPasskey(user: User): Promise<Key | null> {
  if (typeof window === "undefined" || !window.PublicKeyCredential) return null;
  const { items } = await walletApi.passkeys().catch(() => ({ items: [] }));
  if (!items.length) return null;
  const { signInWithPasskey } = await import("../auth/passkey");
  const signedIn = await signInWithPasskey("login");
  if (signedIn.user_id !== user.user_id) return null;
  return passkeyKey?.userId === user.user_id ? passkeyKey.key : null;
}

/**
 * Signs one vault call and relays it, fliq paying the gas. Signs with this browser's key, or, in a browser without
 * one, with the passkey's key when it is on the account (asking the passkey if this session has not). Throws
 * NoDeviceKeyError only when neither can sign.
 */
export async function signAndRelay(user: User, build: Parameters<typeof submitDelegate>[1], onSubmitted?: (result: Awaited<ReturnType<typeof submitDelegate>>) => void) {
  if (!user.near_account) throw new NoDeviceKeyError();
  const account = user.near_account;
  const stored = await loadNearKey(user.user_id).catch(() => null);
  const key = await findSigningKey({
    stored: async () => stored,
    remembered: () => (passkeyKey?.userId === user.user_id ? passkeyKey.key : null),
    askPasskey: () => askPasskey(user),
    onAccount: (publicKey) => isFullAccessKey(account, publicKey),
    keep: (found) => saveNearKey({ ...found, userId: user.user_id }),
  });
  if (!key) throw new NoDeviceKeyError();
  const result = await serial(() => relayWith(account, key, build, onSubmitted));
  // Signed with this browser's own key: put the passkey's key on the account too, once, so the passkey alone can send
  // from any browser or iPhone. Queued after this payment, best effort, never shown.
  if (key === stored) void linkPasskeyKey(user);
  return result;
}

export type { DelegateAction };
