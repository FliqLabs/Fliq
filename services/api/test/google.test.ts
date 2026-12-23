import { createSign, generateKeyPairSync, type JsonWebKey, type KeyObject } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  GoogleTokenVerifier,
  keyNonce,
  parseGoogleSignIn,
  signInWithGoogle,
} from "../apps/api/src/auth/google.js";
import type { Config } from "../apps/api/src/config.js";
import type { Db } from "../apps/api/src/db.js";
import { ApiError } from "../apps/api/src/errors.js";

const CLIENT_ID = "123-web.apps.googleusercontent.com";
const NOW = 1_800_000_000_000;

function rsaKey(kid: string) {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: "jwk" }), kid, alg: "RS256", use: "sig" } as JsonWebKey;
  return { privateKey, jwk };
}

const segment = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

function sign(privateKey: KeyObject, kid: string, claims: Record<string, unknown>, alg = "RS256") {
  const body = `${segment({ alg, kid, typ: "JWT" })}.${segment(claims)}`;
  const signature = createSign("RSA-SHA256").update(body).sign(privateKey).toString("base64url");
  return `${body}.${signature}`;
}

const goodClaims = {
  iss: "https://accounts.google.com",
  aud: CLIENT_ID,
  sub: "10769150350006150715113082367",
  exp: Math.floor(NOW / 1000) + 3600,
  email: "Ada.Lovelace@gmail.com",
  email_verified: true,
};

function verifier(keys: JsonWebKey[], clientIds = [CLIENT_ID]) {
  let fetches = 0;
  const instance = new GoogleTokenVerifier(
    clientIds,
    async () => {
      fetches++;
      return { keys };
    },
    () => NOW,
  );
  return { instance, fetches: () => fetches };
}

async function rejection(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    return error as ApiError;
  }
  throw new Error("expected the token to be rejected");
}

describe("Google ID tokens", () => {
  const google = rsaKey("google-1");

  it("accepts a signed token for a configured client and lowercases the email", async () => {
    const { instance, fetches } = verifier([google.jwk]);
    const token = sign(google.privateKey, "google-1", goodClaims);
    await expect(instance.verify(token)).resolves.toEqual({
      subject: goodClaims.sub,
      email: "ada.lovelace@gmail.com",
      nonce: null,
    });
    await instance.verify(token);
    expect(fetches()).toBe(1);
  });

  it("accepts the bare accounts.google.com issuer", async () => {
    const { instance } = verifier([google.jwk]);
    const token = sign(google.privateKey, "google-1", { ...goodClaims, iss: "accounts.google.com" });
    await expect(instance.verify(token)).resolves.toMatchObject({ email: "ada.lovelace@gmail.com" });
  });

  it("rejects a token signed by a key Google does not publish", async () => {
    const stranger = rsaKey("google-1");
    const { instance, fetches } = verifier([google.jwk]);
    const error = await rejection(instance.verify(sign(stranger.privateKey, "google-1", goodClaims)));
    expect(error).toMatchObject({ status: 401, code: "unauthorized" });
    expect(fetches()).toBe(1);
  });

  it("refreshes the keys once for an unknown kid, so a rotation still signs in", async () => {
    const rotated = rsaKey("google-2");
    const { instance, fetches } = verifier([google.jwk, rotated.jwk]);
    await instance.verify(sign(google.privateKey, "google-1", goodClaims));
    await instance.verify(sign(rotated.privateKey, "google-2", goodClaims));
    expect(fetches()).toBe(1);
    const error = await rejection(instance.verify(sign(rotated.privateKey, "google-3", goodClaims)));
    expect(error.status).toBe(401);
    expect(fetches()).toBe(2);
  });

  it("rejects a wrong audience, issuer, algorithm or a tampered payload", async () => {
    const { instance } = verifier([google.jwk]);
    const wrongAud = sign(google.privateKey, "google-1", {
      ...goodClaims,
      aud: "other.apps.googleusercontent.com",
    });
    const wrongIss = sign(google.privateKey, "google-1", { ...goodClaims, iss: "https://evil.example" });
    const hs256 = sign(google.privateKey, "google-1", goodClaims, "HS256");
    const [header, , signature] = sign(google.privateKey, "google-1", goodClaims).split(".");
    const tampered = `${header}.${segment({ ...goodClaims, email: "mallory@gmail.com" })}.${signature}`;
    for (const token of [wrongAud, wrongIss, hs256, tampered, "not-a-jwt", ""]) {
      expect((await rejection(instance.verify(token))).status).toBe(401);
    }
  });

  it("rejects an expired token", async () => {
    const { instance } = verifier([google.jwk]);
    const expired = sign(google.privateKey, "google-1", { ...goodClaims, exp: Math.floor(NOW / 1000) - 1 });
    const error = await rejection(instance.verify(expired));
    expect(error).toMatchObject({ status: 401, message: "Google sign-in has expired." });
  });

  it("rejects an email Google has not verified", async () => {
    const { instance } = verifier([google.jwk]);
    const unverified = sign(google.privateKey, "google-1", { ...goodClaims, email_verified: false });
    expect((await rejection(instance.verify(unverified))).status).toBe(401);
    const noEmail = sign(google.privateKey, "google-1", { ...goodClaims, email: undefined });
    expect((await rejection(instance.verify(noEmail))).status).toBe(401);
  });

  it("returns the nonce when the token carries one", async () => {
    const { instance } = verifier([google.jwk]);
    const token = sign(google.privateKey, "google-1", { ...goodClaims, nonce: "abc" });
    await expect(instance.verify(token)).resolves.toMatchObject({ nonce: "abc" });
    await expect(instance.verify(sign(google.privateKey, "google-1", goodClaims))).resolves.toMatchObject({
      nonce: null,
    });
  });

  it("is off until client ids are configured", () => {
    expect(verifier([google.jwk], []).instance.enabled).toBe(false);
    expect(verifier([google.jwk]).instance.enabled).toBe(true);
  });
});

describe("Google sign-in with a phone key", () => {
  const google = rsaKey("google-1");
  // The example from Turnkey's social login docs.
  const PUBLIC_KEY = "0394e549c71fa99dd5cf752fba623090be314949b74e4cdf7ca72031dd638e281a";
  const noDb = {} as Db;
  const noConfig = {} as Config;

  it("names the nonce Turnkey expects: the SHA-256 of the key's hex", () => {
    expect(keyNonce(PUBLIC_KEY)).toBe("1663bba492a323085b13895634a3618792c4ec6896f3c34ef3c26396df22ef82");
  });

  it("reads the key in lowercase and refuses anything but a compressed P-256 key", () => {
    expect(parseGoogleSignIn({ id_token: "t", public_key: PUBLIC_KEY.toUpperCase() })).toEqual({
      idToken: "t",
      publicKey: PUBLIC_KEY,
    });
    expect(parseGoogleSignIn({ id_token: "t" })).toEqual({ idToken: "t", publicKey: null });
    for (const bad of ["", "04" + "ab".repeat(64), "02abc", 12]) {
      expect(() => parseGoogleSignIn({ id_token: "t", public_key: bad })).toThrow(ApiError);
    }
    expect(() => parseGoogleSignIn({})).toThrow(ApiError);
  });

  it("answers 400 when the token's nonce was not made for the key", async () => {
    const { instance } = verifier([google.jwk]);
    const wrongNonce = sign(google.privateKey, "google-1", {
      ...goodClaims,
      nonce: keyNonce(`02${"ab".repeat(32)}`),
    });
    const noNonce = sign(google.privateKey, "google-1", goodClaims);
    for (const token of [wrongNonce, noNonce]) {
      const error = await rejection(
        signInWithGoogle(noDb, noConfig, instance, { id_token: token, public_key: PUBLIC_KEY }),
      );
      expect(error).toMatchObject({ status: 400, code: "invalid_request" });
    }
  });
});
