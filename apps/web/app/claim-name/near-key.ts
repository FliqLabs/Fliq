const DATABASE_NAME = "fliq-near-keys";
const STORE_NAME = "keys";
const RECOVERY_PREFIX = "fliq-";
const RECOVERY_VERSION = 1;
const KEY_LENGTH = 32;
const CHECKSUM_LENGTH = 4;
const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export type StoredNearKey = {
  userId: string;
  publicKey: string;
  privateKey: CryptoKey;
  claim?: { name: string; idempotencyKey: string };
};

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decodeBase64Url(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function encodeBase58(bytes: Uint8Array): string {
  const digits: number[] = [];
  for (const byte of bytes) {
    let carry = byte;
    for (let index = 0; index < digits.length; index++) {
      carry += digits[index] * 256;
      digits[index] = carry % 58;
      carry = Math.floor(carry / 58);
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = Math.floor(carry / 58);
    }
  }

  const firstNonZero = bytes.findIndex((byte) => byte !== 0);
  const leadingZeros = firstNonZero === -1 ? bytes.length : firstNonZero;
  return "1".repeat(leadingZeros) + digits.reverse().map((digit) => BASE58_ALPHABET[digit]).join("");
}

async function checksum(bytes: Uint8Array): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return new Uint8Array(digest).slice(0, CHECKSUM_LENGTH);
}

async function importPrivateKey(secret: Uint8Array, publicBytes: Uint8Array): Promise<CryptoKey> {
  const privateKey = await crypto.subtle.importKey(
    "jwk",
    {
      kty: "OKP",
      crv: "Ed25519",
      d: encodeBase64Url(secret),
      x: encodeBase64Url(publicBytes),
    },
    "Ed25519",
    false,
    ["sign"],
  );
  const publicKey = await crypto.subtle.importKey("raw", new Uint8Array(publicBytes), "Ed25519", false, [
    "verify",
  ]);
  const challenge = crypto.getRandomValues(new Uint8Array(KEY_LENGTH));
  const signature = await crypto.subtle.sign("Ed25519", privateKey, challenge);
  if (!(await crypto.subtle.verify("Ed25519", publicKey, signature, challenge))) {
    throw new Error("The recovery code does not contain a matching NEAR key pair.");
  }
  return privateKey;
}

/** A new signing key that never leaves this browser, not even as text. */
export async function createNearKey(): Promise<Pick<StoredNearKey, "publicKey" | "privateKey">> {
  const pair = await crypto.subtle.generateKey("Ed25519", false, ["sign", "verify"]).catch(() => {
    throw new Error("This browser can't set up fliq. Update it, or use another browser.");
  });
  const publicBytes = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  return { publicKey: `ed25519:${encodeBase58(publicBytes)}`, privateKey: pair.privateKey };
}

export async function recoverNearKey(
  recoveryCode: string,
): Promise<Pick<StoredNearKey, "publicKey" | "privateKey">> {
  const normalized = recoveryCode.trim();
  if (!normalized.startsWith(RECOVERY_PREFIX)) throw new Error("Enter a valid fliq recovery code.");

  let bytes: Uint8Array;
  try {
    bytes = decodeBase64Url(normalized.slice(RECOVERY_PREFIX.length));
  } catch {
    throw new Error("Enter a valid fliq recovery code.");
  }

  const payloadLength = 1 + KEY_LENGTH * 2;
  if (bytes.length !== payloadLength + CHECKSUM_LENGTH || bytes[0] !== RECOVERY_VERSION) {
    throw new Error("Enter a valid fliq recovery code.");
  }
  const payload = bytes.slice(0, payloadLength);
  const expected = await checksum(payload);
  if (!expected.every((byte, index) => byte === bytes[payloadLength + index])) {
    throw new Error("The recovery code has a typo. Check it and try again.");
  }

  const secret = payload.slice(1, 1 + KEY_LENGTH);
  const publicBytes = payload.slice(1 + KEY_LENGTH);
  const privateKey = await importPrivateKey(secret, publicBytes);
  secret.fill(0);
  payload.fill(0);
  bytes.fill(0);

  return { publicKey: `ed25519:${encodeBase58(publicBytes)}`, privateKey };
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME, { keyPath: "userId" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error("Could not open secure browser storage."));
  });
}

export async function loadNearKey(userId: string): Promise<StoredNearKey | null> {
  const database = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = database.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).get(userId);
      request.onsuccess = () => resolve((request.result as StoredNearKey | undefined) ?? null);
      request.onerror = () => reject(new Error("Could not read the NEAR key from this browser."));
    });
  } finally {
    database.close();
  }
}

export async function saveNearKey(key: StoredNearKey): Promise<void> {
  const database = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readwrite");
      transaction.objectStore(STORE_NAME).put(key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(new Error("Could not save the NEAR key on this device."));
      transaction.onabort = () => reject(new Error("Could not save the NEAR key on this device."));
    });
  } finally {
    database.close();
  }
}

const PASSKEY_KEY_LABEL = "fliq near key v1";

/** What the passkey's PRF is asked to sign. Fixed, so the same passkey gives the same secret in every browser. */
export async function passkeyKeySalt(): Promise<ArrayBuffer> {
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(PASSKEY_KEY_LABEL));
}

/** The NEAR signing key made from a passkey's PRF output. Any browser with the same passkey makes the same key, so
 *  once it is on the account the user can pay from any of them. Only a non-extractable private key is kept. */
export async function derivePasskeyKey(prf: BufferSource): Promise<Pick<StoredNearKey, "publicKey" | "privateKey">> {
  const material = await crypto.subtle.importKey("raw", prf, "HKDF", false, ["deriveBits"]);
  const secret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: new TextEncoder().encode(PASSKEY_KEY_LABEL) },
      material,
      KEY_LENGTH * 8,
    ),
  );
  const pkcs8 = new Uint8Array(16 + KEY_LENGTH);
  pkcs8.set([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20]);
  pkcs8.set(secret, 16);
  const extractable = await crypto.subtle.importKey("pkcs8", pkcs8, "Ed25519", true, ["sign"]);
  pkcs8.fill(0);
  const jwk = await crypto.subtle.exportKey("jwk", extractable);
  if (!jwk.x) throw new Error("The browser returned an invalid NEAR key.");
  const publicBytes = decodeBase64Url(jwk.x);
  const privateKey = await importPrivateKey(secret, publicBytes);
  secret.fill(0);
  return { publicKey: `ed25519:${encodeBase58(publicBytes)}`, privateKey };
}
