import assert from "node:assert/strict";
import { test } from "node:test";
import { findSigningKey } from "../app/lib/signing-key.ts";

const browserKey = { publicKey: "ed25519:browser", privateKey: {} };
const passkeyKey = { publicKey: "ed25519:passkey", privateKey: {} };

function sources(overrides = {}) {
  const calls = { asked: 0, kept: [], checked: [] };
  const value = {
    stored: async () => null,
    remembered: () => null,
    askPasskey: async () => {
      calls.asked += 1;
      return passkeyKey;
    },
    onAccount: async (publicKey) => {
      calls.checked.push(publicKey);
      return true;
    },
    keep: async (key) => {
      calls.kept.push(key.publicKey);
    },
    ...overrides,
  };
  return { value, calls };
}

test("a browser that holds a key signs with it and never asks the passkey", async () => {
  const { value, calls } = sources({ stored: async () => browserKey });
  assert.equal(await findSigningKey(value), browserKey);
  assert.equal(calls.asked, 0);
  assert.deepEqual(calls.checked, ["ed25519:browser"]);
});

test("a saved key the account no longer trusts gives way to the passkey, or to nothing", async () => {
  const stored = async () => browserKey;
  const trusted = sources({ stored, onAccount: async (publicKey) => publicKey === passkeyKey.publicKey });
  assert.equal(await findSigningKey(trusted.value), passkeyKey);
  assert.deepEqual(trusted.calls.kept, ["ed25519:passkey"]);
  const none = sources({ stored, askPasskey: async () => null, onAccount: async () => false });
  assert.equal(await findSigningKey(none.value), null);
});

test("a new browser asks the passkey, signs with its key and keeps it", async () => {
  const { value, calls } = sources();
  assert.equal(await findSigningKey(value), passkeyKey);
  assert.equal(calls.asked, 1);
  assert.deepEqual(calls.kept, ["ed25519:passkey"]);
});

test("the passkey key from this session's prompt is used without asking again", async () => {
  const { value, calls } = sources({ remembered: () => passkeyKey });
  assert.equal(await findSigningKey(value), passkeyKey);
  assert.equal(calls.asked, 0);
});

test("a passkey key that is not on the account signs nothing and is not kept", async () => {
  const { value, calls } = sources({ onAccount: async () => false });
  assert.equal(await findSigningKey(value), null);
  assert.deepEqual(calls.kept, []);
});

test("a remembered key that is not on the account does not ask the same passkey again", async () => {
  const { value, calls } = sources({ remembered: () => passkeyKey, onAccount: async () => false });
  assert.equal(await findSigningKey(value), null);
  assert.equal(calls.asked, 0);
});

test("a passkey without PRF signs nothing", async () => {
  const { value } = sources({ askPasskey: async () => null });
  assert.equal(await findSigningKey(value), null);
});

test("a browser that cannot save keys still signs this payment", async () => {
  const { value } = sources({ keep: async () => Promise.reject(new Error("no storage")) });
  assert.equal(await findSigningKey(value), passkeyKey);
});

test("a cancelled passkey prompt is passed on, so the screen can say so", async () => {
  const { value } = sources({ askPasskey: async () => Promise.reject(new Error("cancelled")) });
  await assert.rejects(findSigningKey(value), /cancelled/);
});
