/* Which key signs a payment in this browser. Self-contained so the node tests can import it without a bundler. */

export type SigningKey = { publicKey: string; privateKey: CryptoKey };

export type SigningKeySources = {
  /** The key this browser saved for the user, if any. */
  stored: () => Promise<SigningKey | null>;
  /** The passkey's key from a passkey prompt earlier in this session, if any. */
  remembered: () => SigningKey | null;
  /** Shows the passkey prompt and returns the key its PRF makes. Null when this browser or passkey cannot. */
  askPasskey: () => Promise<SigningKey | null>;
  /** True when the key is a full-access key on the account. */
  onAccount: (publicKey: string) => Promise<boolean>;
  /** Saves the key as this browser's key, so the next payment needs no passkey key lookup. */
  keep: (key: SigningKey) => Promise<void>;
};

/**
 * The browser's own key when the account still trusts it. Otherwise the passkey's key, when it is on the account: from this session's
 * passkey prompt, or from a new one. The passkey is asked at most once per call, and only when nothing else is known:
 * a remembered key that is not on the account would come back the same from the same passkey. Null when no key here
 * can sign for the account.
 */
export async function findSigningKey(sources: SigningKeySources): Promise<SigningKey | null> {
  const stored = await sources.stored().catch(() => null);
  if (stored && (await sources.onAccount(stored.publicKey))) return stored;
  const key = sources.remembered() ?? (await sources.askPasskey());
  if (!key || !(await sources.onAccount(key.publicKey))) return null;
  // Saving is a convenience: a browser that cannot store keys still signs this payment.
  await sources.keep(key).catch(() => undefined);
  return key;
}
