import assert from "node:assert/strict";
import test from "node:test";
import { assetLinks } from "../app/lib/android-asset-links.ts";

test("the Android app may use passkeys for fliq.cash", () => {
  const [link] = assetLinks;
  assert.ok(link.relation.includes("delegate_permission/common.get_login_creds"));
  assert.equal(link.target.namespace, "android_app");
  assert.equal(link.target.package_name, "cash.fliq.app");
});

test("every fingerprint is a SHA-256 in colon form", () => {
  for (const fingerprint of assetLinks[0].target.sha256_cert_fingerprints) {
    assert.match(fingerprint, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  }
});
