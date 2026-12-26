import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import { createNearKey, derivePasskeyKey, recoverNearKey } from "../app/claim-name/near-key.ts";

const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function decodeBase58(value) {
  let number = 0n;
  for (const character of value) number = number * 58n + BigInt(alphabet.indexOf(character));
  const bytes = [];
  while (number > 0n) {
    bytes.unshift(Number(number % 256n));
    number /= 256n;
  }
  return Buffer.from([...Array(value.match(/^1*/)[0].length).fill(0), ...bytes]);
}

// The code people saved when sign-up still showed one: version, secret, public key, then a checksum.
function savedRecoveryCode() {
  const { privateKey } = generateKeyPairSync("ed25519");
  const { d, x } = privateKey.export({ format: "jwk" });
  const publicBytes = Buffer.from(x, "base64url");
  const payload = Buffer.concat([Buffer.from([1]), Buffer.from(d, "base64url"), publicBytes]);
  const checksum = createHash("sha256").update(payload).digest().subarray(0, 4);
  return { code: `fliq-${Buffer.concat([payload, checksum]).toString("base64url")}`, privateKey, publicBytes };
}

test("a new key signs, matches its public key and cannot be read out", async () => {
  const { publicKey, privateKey } = await createNearKey();
  assert.equal(privateKey.extractable, false);
  const raw = decodeBase58(publicKey.slice("ed25519:".length));
  const verifier = await crypto.subtle.importKey("raw", raw, "Ed25519", false, ["verify"]);
  const message = new TextEncoder().encode("fliq new key test");
  const signature = await crypto.subtle.sign("Ed25519", privateKey, message);
  assert.equal(await crypto.subtle.verify("Ed25519", verifier, signature, message), true);
});

test("a recovery code saved at an earlier sign-up still restores its key", async () => {
  const saved = savedRecoveryCode();
  const restored = await recoverNearKey(saved.code);
  assert.deepEqual(decodeBase58(restored.publicKey.slice("ed25519:".length)), saved.publicBytes);
  assert.equal(restored.privateKey.extractable, false);

  const message = new TextEncoder().encode("fliq recovery test");
  const signature = await crypto.subtle.sign("Ed25519", restored.privateKey, message);
  assert.deepEqual(Buffer.from(signature), sign(null, message, saved.privateKey));
});

test("every key is written out in full, also when its last base58 digit is a zero", async () => {
  const message = new TextEncoder().encode("fliq base58 test");
  let endingInOne = 0;
  for (let seed = 0; seed < 200; seed++) {
    const { publicKey, privateKey } = await derivePasskeyKey(new Uint8Array(32).fill(seed));
    if (publicKey.endsWith("1")) endingInOne++;
    const raw = decodeBase58(publicKey.slice("ed25519:".length));
    const verifier = await crypto.subtle.importKey("raw", raw, "Ed25519", false, ["verify"]);
    const signature = await crypto.subtle.sign("Ed25519", privateKey, message);
    assert.equal(await crypto.subtle.verify("Ed25519", verifier, signature, message), true, publicKey);
  }
  assert.ok(endingInOne > 0, "the seeds include the case that was cut short");
});

test("a changed recovery code is rejected", async () => {
  const { code } = savedRecoveryCode();
  const changed = code.slice(0, 20) + (code[20] === "A" ? "B" : "A") + code.slice(21);
  await assert.rejects(recoverNearKey(changed), /typo/);
});

test("the same passkey secret makes the same NEAR key, and a different one does not", async () => {
  const prf = new Uint8Array(32).fill(7);
  const first = await derivePasskeyKey(prf);
  const again = await derivePasskeyKey(new Uint8Array(32).fill(7));
  const other = await derivePasskeyKey(new Uint8Array(32).fill(8));

  assert.equal(first.publicKey, again.publicKey);
  assert.notEqual(first.publicKey, other.publicKey);
  assert.equal(first.privateKey.extractable, false);
  assert.equal(decodeBase58(first.publicKey.slice("ed25519:".length)).length, 32);

  const message = new TextEncoder().encode("fliq passkey key test");
  const signature = await crypto.subtle.sign("Ed25519", first.privateKey, message);
  const publicKey = await crypto.subtle.importKey(
    "raw",
    decodeBase58(first.publicKey.slice("ed25519:".length)),
    "Ed25519",
    false,
    ["verify"],
  );
  assert.equal(await crypto.subtle.verify("Ed25519", publicKey, signature, message), true);
});
