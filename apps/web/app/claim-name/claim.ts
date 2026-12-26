import type { User } from "../lib/fliq-api";
import type { StoredNearKey } from "./near-key";

type ClaimPending = { status: "pending"; near_account: string };
export type ClaimReply = User | ClaimPending;

export type ClaimDeps = {
  load: () => Promise<StoredNearKey | null>;
  newKey: () => Promise<Pick<StoredNearKey, "publicKey" | "privateKey">>;
  save: (key: StoredNearKey) => Promise<void>;
  send: (name: string, publicKey: string, idempotencyKey: string) => Promise<ClaimReply>;
  wait: (milliseconds: number) => Promise<void>;
};

const ATTEMPTS = 5;
const RETRY_MS = 2_000;

/**
 * Claims a fliq name. The account is made with a key the user never sees. The key and the request id are saved before
 * the first request, so trying again after a lost reply or a reload finishes the same account instead of failing as
 * taken. Null when the account is still being made after every attempt.
 */
export async function claimName(deps: ClaimDeps, userId: string, name: string): Promise<User | null> {
  const saved = await deps.load();
  const claim = saved?.claim?.name === name ? saved.claim : { name, idempotencyKey: crypto.randomUUID() };
  const { publicKey, privateKey } = saved ?? (await deps.newKey());
  await deps.save({ userId, publicKey, privateKey, claim });

  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    const reply = await deps.send(name, publicKey, claim.idempotencyKey);
    if (!("status" in reply)) {
      await deps.save({ userId, publicKey, privateKey });
      return reply;
    }
    if (attempt < ATTEMPTS) await deps.wait(RETRY_MS);
  }
  return null;
}
