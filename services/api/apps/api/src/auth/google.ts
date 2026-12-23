import { createPublicKey, createVerify, type JsonWebKey, type KeyObject } from "node:crypto";
import { newId } from "../../../../packages/db/src/ids.js";
import type { Config } from "../config.js";
import type { Db } from "../db.js";
import { ApiError, unauthorized } from "../errors.js";
import { openSession } from "./sessions.js";

export const GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const GOOGLE_ISSUERS = ["accounts.google.com", "https://accounts.google.com"];
const JWKS_TTL_MS = 60 * 60 * 1000;

export interface GoogleIdentity {
  subject: string;
  email: string;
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
    return { subject: claims.sub, email: claims.email.trim().toLowerCase() };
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

export async function signInWithGoogle(
  db: Db,
  config: Config,
  verifier: GoogleTokenVerifier,
  idToken: string,
) {
  if (!verifier.enabled) throw googleUnavailable();
  const { email } = await verifier.verify(idToken);
  const user = await db.user.upsert({ where: { email }, update: {}, create: { id: newId("usr"), email } });
  return openSession(db, config, user.id);
}
