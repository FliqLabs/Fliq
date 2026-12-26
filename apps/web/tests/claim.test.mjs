import assert from "node:assert/strict";
import { test } from "node:test";
import { claimName } from "../app/claim-name/claim.ts";

const pending = { status: "pending", near_account: "ada.fliq.near" };
const user = { user_id: "u1", near_account: "ada.fliq.near" };

function browser(replies) {
  let stored = null;
  const sent = [];
  let made = 0;
  return {
    sent,
    stored: () => stored,
    made: () => made,
    deps: {
      load: async () => stored,
      newKey: async () => ({ publicKey: `ed25519:key${++made}`, privateKey: {} }),
      save: async (key) => {
        stored = key;
      },
      send: async (name, publicKey, idempotencyKey) => {
        assert.equal(stored?.publicKey, publicKey, "the key is saved before it is sent");
        sent.push({ name, publicKey, idempotencyKey });
        const reply = replies.shift();
        if (reply instanceof Error) throw reply;
        return reply;
      },
      wait: async () => {},
    },
  };
}

test("a claim saves its key first, waits for the account and then forgets the claim", async () => {
  const { deps, sent, stored } = browser([pending, pending, user]);
  assert.equal(await claimName(deps, "u1", "ada"), user);
  assert.equal(sent.length, 3);
  assert.equal(new Set(sent.map((request) => JSON.stringify(request))).size, 1);
  assert.equal(stored().claim, undefined);
  assert.equal(stored().publicKey, "ed25519:key1");
});

test("trying again after a lost reply sends the same key and request", async () => {
  const { deps, sent, made } = browser([new Error("offline"), user]);
  await assert.rejects(claimName(deps, "u1", "ada"), /offline/);
  assert.equal(await claimName(deps, "u1", "ada"), user);
  assert.deepEqual(sent[0], sent[1]);
  assert.equal(made(), 1);
});

test("another name keeps the key but is a new request", async () => {
  const { deps, sent, made } = browser([new Error("taken"), user]);
  await assert.rejects(claimName(deps, "u1", "ada"), /taken/);
  await claimName(deps, "u1", "ada-pay");
  assert.equal(sent[0].publicKey, sent[1].publicKey);
  assert.notEqual(sent[0].idempotencyKey, sent[1].idempotencyKey);
  assert.equal(made(), 1);
});

test("an account that is still being made after every attempt can be finished later", async () => {
  const { deps, sent, stored } = browser([...Array(5).fill(pending), user]);
  assert.equal(await claimName(deps, "u1", "ada"), null);
  assert.equal(stored().claim.name, "ada");
  assert.equal(await claimName(deps, "u1", "ada"), user);
  assert.equal(sent[5].idempotencyKey, sent[0].idempotencyKey);
});
