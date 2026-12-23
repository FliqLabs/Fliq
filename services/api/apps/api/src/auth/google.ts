import { createHash, createPublicKey, createVerify, type JsonWebKey, type KeyObject } from "node:crypto";
import { newId } from "../../../../packages/db/src/ids.js";
import type { Config } from "../config.js";
import type { Db } from "../db.js";
import { ApiError, invalidRequest, unauthorized } from "../errors.js";
import type { GoogleKey, SolanaWallets } from "../solana-wallet.js";
import { openSession } from "./sessions.js";

export const GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const GOOGLE_ISSUERS = ["accounts.google.com", "https://accounts.google.com"];
const JWKS_TTL_MS = 60 * 60 * 1000;

export interface GoogleIdentity {
  subject: string;
  email: string;
  nonce: string | null;
}

export type JwksFetcher = () => Promise<{ keys: JsonWebKey[] }>;

async function fetchGoogleJwks(): Promise<{ keys: JsonWebKey[] }> {
  const response = await fetch(GOOGLE_JWKS_URL);
  if (!response.ok) throw new Error(`google jwks responded ${response.status}`);
  return (await response.json()) as { keys: JsonWebKey[] };
}

// Google rotates its signing keys about daily. Keys are kept for an hour; a token signed by a key not in the cache
// refreshes it once, so a rotation never fails a sign-in.
export class GoogleTokenVerifier {
  private keys = new Map<string, KeyObject>();
  private fetchedAt = 0;

  constructor(
    private readonly clientIds: string[],
    private readonly fetchJwks: JwksFetcher = fetchGoogleJwks,
    private readonly now: () => number = Date.now,
  ) {}

  get enabled(): boolean {
    return this.clientIds.length > 0;
  }

  async verify(idToken: string): Promise<GoogleIdentity> {
    const parts = idToken.split(".");
    if (parts.length !== 3) throw unauthorized("Google sign-in failed.");
    const [header, payload, signature] = parts as [string, string, string];
    const { alg, kid } = decodeSegment<{ alg?: string; kid?: string }>(header);
    if (alg !== "RS256" || !kid) throw unauthorized("Google sign-in failed.");

    const key = await this.keyFor(kid);
    if (!key) throw unauthorized("Google sign-in failed.");
    const verifier = createVerify("RSA-SHA256");
    verifier.update(`${header}.${payload}`);
    if (!verifier.verify(key, Buffer.from(signature, "base64url")))
      throw unauthorized("Google sign-in failed.");

    const claims = decodeSegment<GoogleClaims>(payload);
    const nowSeconds = Math.floor(this.now() / 1000);
    if (!GOOGLE_ISSUERS.includes(claims.iss ?? "")) throw unauthorized("Google sign-in failed.");
    if (!claims.aud || !this.clientIds.includes(claims.aud)) throw unauthorized("Google sign-in failed.");
    if (typeof claims.exp !== "number" || claims.exp <= nowSeconds)
      throw unauthorized("Google sign-in has expired.");
    if (!claims.sub) throw unauthorized("Google sign-in failed.");
    if (!claims.email || claims.email_verified !== true)
      throw unauthorized("Your Google account's email is not verified.");
    return {
      subject: claims.sub,
      email: claims.email.trim().toLowerCase(),
      nonce: typeof claims.nonce === "string" ? claims.nonce : null,
    };
  }

  private async keyFor(kid: string): Promise<KeyObject | undefined> {
    if (this.fetchedAt + JWKS_TTL_MS <= this.now() || !this.keys.has(kid)) await this.refresh();
    return this.keys.get(kid);
  }

  private async refresh(): Promise<void> {
    const { keys } = await this.fetchJwks();
    this.keys = new Map(
      keys
        .filter((jwk) => jwk.kty === "RSA" && typeof jwk.kid === "string")
        .map((jwk) => [jwk.kid as string, createPublicKey({ key: jwk, format: "jwk" })]),
    );
    this.fetchedAt = this.now();
  }
}

interface GoogleClaims {
  iss?: string;
  aud?: string;
  sub?: string;
  exp?: number;
  email?: string;
  email_verified?: boolean;
  nonce?: string;
}

function decodeSegment<T>(segment: string): T {
  try {
    return JSON.parse(Buffer.from(segment, "base64url").toString("utf8")) as T;
  } catch {
    throw unauthorized("Google sign-in failed.");
  }
}

export function googleUnavailable(): ApiError {
  return new ApiError(503, "route_unavailable", "Google sign-in is not set up on this server.");
}

export type GoogleSignIn = { id_token?: unknown; public_key?: unknown };

// Turnkey ties a Google id token to one key: the token's nonce must be the SHA-256 of the key's lowercase hex.
export function keyNonce(publicKey: string): string {
  return createHash("sha256").update(publicKey, "utf8").digest("hex");
}

export function parseGoogleSignIn(input: GoogleSignIn): { idToken: string; publicKey: string | null } {
  if (typeof input.id_token !== "string" || !input.id_token) throw invalidRequest("id_token is required.");
  if (input.public_key === undefined || input.public_key === null)
    return { idToken: input.id_token, publicKey: null };
  const publicKey = typeof input.public_key === "string" ? input.public_key.toLowerCase() : "";
  if (!/^0[23][0-9a-f]{64}$/.test(publicKey))
    throw invalidRequest("public_key must be a compressed P-256 key.");
  return { idToken: input.id_token, publicKey };
}

// With a public key, the phone gets a dollar wallet it can sign for: a new one for a new account, or its key added to
// the account's wallet. Without one the sign-in is just a session, as before.
export async function signInWithGoogle(
  db: Db,
  config: Config,
  verifier: GoogleTokenVerifier,
  input: GoogleSignIn,
  wallets?: Pick<SolanaWallets, "provisionWithGoogle" | "addGoogleKey">,
) {
  if (!verifier.enabled) throw googleUnavailable();
  const { idToken, publicKey } = parseGoogleSignIn(input);
  const { email, nonce } = await verifier.verify(idToken);
  if (publicKey && nonce !== keyNonce(publicKey))
    throw invalidRequest("The Google sign-in was not made for this phone's key.");
  const user = await db.user.upsert({ where: { email }, update: {}, create: { id: newId("usr"), email } });
  if (publicKey && wallets) {
    const key: GoogleKey = { publicKey, idToken };
    const wallet = await db.solanaWallet.findUnique({ where: { userId: user.id } });
    if (wallet) await wallets.addGoogleKey(db, user.id, key);
    else await wallets.provisionWithGoogle(db, user.id, key);
  }
  return openSession(db, config, user.id);
}
