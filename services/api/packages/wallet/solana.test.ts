import {
  createKeyPairFromPrivateKeyBytes,
  decompileTransactionMessage,
  getAddressFromPublicKey,
  getBase64Encoder,
  partiallySignTransaction,
  getTransactionEncoder,
  generateKeyPairSigner,
  getBase58Decoder,
  verifySignature,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  type Address,
} from "@solana/kit";
import { TOKEN_PROGRAM_ADDRESS, parseTransferCheckedInstruction } from "@solana-program/token";
import { describe, expect, it } from "vitest";
import {
  SolanaError,
  USDC_MINT,
  broadcast,
  createSolanaRpc,
  feePayerFromKey,
  findMemoSignature,
  openUsdcAccount,
  prepareUsdcAccount,
  prepareUsdcTransfer,
  renewTransaction,
  sendCoSigned,
  signTreasuryUsdc,
  signatureState,
  usdcAccountOf,
  usdcBalance,
  type SolanaRpc,
} from "./solana";

const BLOCKHASH = "4sGjMW1sUnHzSxGspuhpqLDx6wiyjNtZAMdL4VZHirAn";

function fakeRpc(existing: Set<string>, tokenAmounts: string[] = []): SolanaRpc & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async call(method, params) {
      calls.push(method);
      if (method === "getLatestBlockhash")
        return { value: { blockhash: BLOCKHASH, lastValidBlockHeight: 300 } };
      if (method === "getAccountInfo")
        return { value: existing.has(params[0] as string) ? { data: ["", "base64"] } : null };
      if (method === "getTokenAccountsByOwner")
        return {
          value: tokenAmounts.map((amount) => ({
            account: { data: { parsed: { info: { tokenAmount: { amount } } } } },
          })),
        };
      throw new Error(`unexpected ${method}`);
    },
  };
}

function decode(hex: string) {
  const transaction = getTransactionDecoder().decode(Buffer.from(hex, "hex"));
  const message = decompileTransactionMessage(
    getCompiledTransactionMessageDecoder().decode(transaction.messageBytes),
  );
  return { transaction, message };
}

async function wallets() {
  const [from, to] = await Promise.all([generateKeyPairSigner(), generateKeyPairSigner()]);
  return { from: from.address, to: to.address };
}

describe("USDC on Solana", () => {
  it("builds an unsigned TransferChecked of the exact amount, from the user's USDC account, paid by the user", async () => {
    const { from, to } = await wallets();
    const rpc = fakeRpc(new Set([await usdcAccountOf(to)]));
    const prepared = await prepareUsdcTransfer(rpc, { from, to, units: 12_340_000n });

    expect(prepared).toMatchObject({
      signWiths: [from],
      caip2: "solana:mainnet",
      recentBlockhash: BLOCKHASH,
      lastValidBlockHeight: 300n,
    });
    const { transaction, message } = decode(prepared.unsignedTransaction);
    expect(Object.values(transaction.signatures)).toEqual([null]);
    expect(message.feePayer.address).toBe(from);
    expect(message.instructions).toHaveLength(1);
    const instruction = message.instructions[0]!;
    expect(instruction.programAddress).toBe(TOKEN_PROGRAM_ADDRESS);
    const parsed = parseTransferCheckedInstruction(
      instruction as Parameters<typeof parseTransferCheckedInstruction>[0],
    );
    expect(parsed.data).toMatchObject({ amount: 12_340_000n, decimals: 6 });
    expect(parsed.accounts.mint.address).toBe(USDC_MINT);
    expect(parsed.accounts.source.address).toBe(await usdcAccountOf(from));
    expect(parsed.accounts.destination.address).toBe(await usdcAccountOf(to));
    expect(parsed.accounts.authority.address).toBe(from);
  });

  it("adds the provider's memo after the transfer", async () => {
    const { from, to } = await wallets();
    const prepared = await prepareUsdcTransfer(fakeRpc(new Set([await usdcAccountOf(to)])), {
      from,
      to,
      units: 1n,
      memo: "order-42",
    });
    const memo = decode(prepared.unsignedTransaction).message.instructions[1]!;
    expect(memo.programAddress).toBe("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
    expect(new TextDecoder().decode(memo.data as Uint8Array)).toBe("order-42");
  });

  it("moves fliq's send fee to the treasury in the same transaction, after the transfer", async () => {
    const { from, to } = await wallets();
    const treasury = (await generateKeyPairSigner()).address;
    const rpc = fakeRpc(new Set([await usdcAccountOf(to), await usdcAccountOf(treasury)]));
    const prepared = await prepareUsdcTransfer(rpc, {
      from,
      to,
      units: 5_000_000n,
      feePayer: treasury,
      fee: { to: treasury, units: 200_000n },
    });
    const { message } = decode(prepared.unsignedTransaction);
    expect(message.feePayer.address).toBe(treasury);
    expect(message.instructions).toHaveLength(2);
    const fee = parseTransferCheckedInstruction(
      message.instructions[1] as Parameters<typeof parseTransferCheckedInstruction>[0],
    );
    expect(fee.data).toMatchObject({ amount: 200_000n, decimals: 6 });
    expect(fee.accounts.source.address).toBe(await usdcAccountOf(from));
    expect(fee.accounts.destination.address).toBe(await usdcAccountOf(treasury));
    expect(fee.accounts.authority.address).toBe(from);
  });

  it("adds no fee leg for a fee of zero", async () => {
    const { from, to } = await wallets();
    const prepared = await prepareUsdcTransfer(fakeRpc(new Set([await usdcAccountOf(to)])), {
      from,
      to,
      units: 1n,
      fee: { to, units: 0n },
    });
    expect(decode(prepared.unsignedTransaction).message.instructions).toHaveLength(1);
  });

  it("refuses a recipient with no USDC account instead of making the user pay rent", async () => {
    const { from, to } = await wallets();
    const rpc = fakeRpc(new Set());
    await expect(prepareUsdcTransfer(rpc, { from, to, units: 1n })).rejects.toMatchObject({
      code: "no_usdc_account",
    });
    expect(rpc.calls).not.toContain("getLatestBlockhash");
  });

  it.each([0n, -1n])("refuses an amount of %s", async (units) => {
    const { from, to } = await wallets();
    await expect(prepareUsdcTransfer(fakeRpc(new Set()), { from, to, units })).rejects.toBeInstanceOf(
      SolanaError,
    );
  });

  it("refuses something that is not a Solana address", async () => {
    const { from } = await wallets();
    await expect(
      prepareUsdcTransfer(fakeRpc(new Set()), { from, to: "0xabc", units: 1n }),
    ).rejects.toMatchObject({ code: "invalid_address" });
  });

  it("creates a user's USDC account with fliq's fee payer paying the rent", async () => {
    const { from: payer, to: owner } = await wallets();
    const prepared = await prepareUsdcAccount(fakeRpc(new Set()), { payer, owner });
    const { message } = decode(prepared.unsignedTransaction);
    expect(message.feePayer.address).toBe(payer);
    expect(prepared.signWiths).toEqual([payer]);
    const accounts = message.instructions[0]!.accounts!.map((meta) => meta.address as Address);
    expect(accounts.slice(0, 4)).toEqual([payer, await usdcAccountOf(owner), owner, USDC_MINT]);
  });

  it("sums the user's USDC accounts in base units", async () => {
    const { from } = await wallets();
    expect(await usdcBalance(fakeRpc(new Set(), ["1500000", "250000"]), from)).toBe(1_750_000n);
    expect(await usdcBalance(fakeRpc(new Set(), []), from)).toBe(0n);
  });
});

describe("fliq's fee payer", () => {
  async function secret() {
    const { privateKey, publicKey } = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
    const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", privateKey));
    const raw = new Uint8Array(await crypto.subtle.exportKey("raw", publicKey));
    return Uint8Array.from([...pkcs8.slice(-32), ...raw]);
  }

  it("reads the key as solana-keygen writes it, or in base58, to the same address", async () => {
    const bytes = await secret();
    const fromJson = await feePayerFromKey(JSON.stringify([...bytes]));
    const fromBase58 = await feePayerFromKey(getBase58Decoder().decode(bytes));
    expect(fromJson.address).toBe(fromBase58.address);
  });

  it("refuses anything that is not a 64-byte secret key", async () => {
    await expect(feePayerFromKey("[1,2,3]")).rejects.toThrow(/64 bytes/);
    await expect(feePayerFromKey("not base58 0OIl")).rejects.toThrow(SolanaError);
  });

  it("opens a user's USDC account signed by the fee payer alone, and sends it", async () => {
    const payer = await feePayerFromKey(JSON.stringify([...(await secret())]));
    const { to: owner } = await wallets();
    let sent: string | null = null;
    const rpc: SolanaRpc = {
      async call(method, params) {
        if (method === "getLatestBlockhash")
          return { value: { blockhash: BLOCKHASH, lastValidBlockHeight: 300 } };
        if (method === "sendTransaction") {
          sent = params[0] as string;
          expect(params[1]).toEqual({ encoding: "base64", preflightCommitment: "confirmed" });
          return "sig-open";
        }
        throw new Error(`unexpected ${method}`);
      },
    };
    expect(await openUsdcAccount(rpc, payer, owner)).toBe("sig-open");
    const transaction = getTransactionDecoder().decode(Buffer.from(sent as unknown as string, "base64"));
    expect(Object.keys(transaction.signatures)).toEqual([payer.address]);
    const signature = transaction.signatures[payer.address as Address];
    expect(signature).toBeTruthy();
    expect(await verifySignature(payer.keyPair.publicKey, signature!, transaction.messageBytes)).toBe(true);
  });
});

describe("the vault autopay's treasury transfer", () => {
  it("is signed with its signature known and nothing sent", async () => {
    const { privateKey, publicKey } = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
    const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", privateKey));
    const raw = new Uint8Array(await crypto.subtle.exportKey("raw", publicKey));
    const payer = await feePayerFromKey(JSON.stringify([...pkcs8.slice(-32), ...raw]));
    const { to } = await wallets();
    const rpc = fakeRpc(new Set());
    const signed = await signTreasuryUsdc(rpc, payer, { to, units: 9_569n, memo: "fliq vault move usr_x" });
    expect(rpc.calls).not.toContain("sendTransaction");
    expect(signed.lastValidBlockHeight).toBe(300n);
    const transaction = getTransactionDecoder().decode(Buffer.from(signed.wire, "base64"));
    const signature = transaction.signatures[payer.address as Address];
    expect(getBase58Decoder().decode(signature!)).toBe(signed.signature);
  });

  it("is found again only by a successful transaction with exactly its memo", async () => {
    const { to: treasury } = await wallets();
    const rpc: SolanaRpc = {
      async call(method) {
        if (method !== "getSignaturesForAddress") throw new Error(`unexpected ${method}`);
        return [
          { signature: "failed", err: { InstructionError: [0, "x"] }, memo: "[21] fliq vault move usr_a" },
          { signature: "longer", err: null, memo: "[22] fliq vault move usr_ab" },
          { signature: "other", err: null, memo: null },
          { signature: "landed", err: null, memo: "[5] hello; [21] fliq vault move usr_a" },
        ];
      },
    };
    expect(await findMemoSignature(rpc, treasury, "fliq vault move usr_a")).toBe("landed");
    expect(await findMemoSignature(rpc, treasury, "fliq vault move usr_b")).toBeNull();
  });
});

describe("fliq's fee payer pays the fee", () => {
  async function keys() {
    const user = await generateKeyPairSigner();
    const keyPair = await createKeyPairFromPrivateKeyBytes(crypto.getRandomValues(new Uint8Array(32)));
    const payer = { address: await getAddressFromPublicKey(keyPair.publicKey), keyPair };
    return { user, payer };
  }

  it("lets the user sign only the transfer and the fee payer pay the fee, opening a new account when asked", async () => {
    const { user, payer } = await keys();
    const to = (await generateKeyPairSigner()).address;
    await expect(
      prepareUsdcTransfer(fakeRpc(new Set()), { from: user.address, to, units: 1n, feePayer: payer.address }),
    ).rejects.toMatchObject({ code: "no_usdc_account" });
    const prepared = await prepareUsdcTransfer(fakeRpc(new Set()), {
      from: user.address,
      to,
      units: 2_000_000n,
      feePayer: payer.address,
      openAccount: true,
    });
    const { message } = decode(prepared.unsignedTransaction);
    expect(message.feePayer.address).toBe(payer.address);
    expect(prepared.signWiths).toEqual([user.address]);
    expect(message.instructions).toHaveLength(2);
  });

  it("lets fliq's treasury open a new wallet's account when it pays, but never a user paying its own fee", async () => {
    const { user, payer } = await keys();
    const to = (await generateKeyPairSigner()).address;
    await expect(
      prepareUsdcTransfer(fakeRpc(new Set()), { from: user.address, to, units: 1n, openAccount: true }),
    ).rejects.toMatchObject({ code: "no_usdc_account" });
    const prepared = await prepareUsdcTransfer(fakeRpc(new Set()), {
      from: payer.address,
      to,
      units: 1_000_000n,
      feePayer: payer.address,
      openAccount: true,
    });
    const { message } = decode(prepared.unsignedTransaction);
    expect(message.feePayer.address).toBe(payer.address);
    expect(message.instructions, "Open the account, then transfer").toHaveLength(2);
  });

  it("adds the fee payer's signature to what the user signed and sends it, and refuses any other transaction", async () => {
    const { user, payer } = await keys();
    const to = (await generateKeyPairSigner()).address;
    const rpc = fakeRpc(new Set([await usdcAccountOf(to)]));
    const prepared = await prepareUsdcTransfer(rpc, {
      from: user.address,
      to,
      units: 5n,
      feePayer: payer.address,
    });
    const unsigned = getTransactionDecoder().decode(Buffer.from(prepared.unsignedTransaction, "hex"));
    const byUser = await partiallySignTransaction([user.keyPair], unsigned);
    const signedHex = Buffer.from(getTransactionEncoder().encode(byUser) as Uint8Array).toString("hex");

    let wire = "";
    const sending: SolanaRpc = {
      async call(method, params) {
        if (method !== "sendTransaction") throw new Error(method);
        wire = params[0] as string;
        return "sig";
      },
    };
    expect(
      await sendCoSigned(sending, payer, {
        unsignedTransaction: prepared.unsignedTransaction,
        signedTransaction: signedHex,
      }),
    ).toMatch(/^[1-9A-HJ-NP-Za-km-z]{64,90}$/);
    const sent = getTransactionDecoder().decode(getBase64Encoder().encode(wire));
    for (const signer of [user.address, payer.address]) {
      const signature = sent.signatures[signer];
      expect(signature, signer).toBeTruthy();
    }
    const payerKey = payer.keyPair.publicKey;
    expect(await verifySignature(payerKey, sent.signatures[payer.address]!, sent.messageBytes)).toBe(true);

    const other = await prepareUsdcTransfer(rpc, {
      from: user.address,
      to,
      units: 6n,
      feePayer: payer.address,
    });
    await expect(
      sendCoSigned(sending, payer, {
        unsignedTransaction: other.unsignedTransaction,
        signedTransaction: signedHex,
      }),
    ).rejects.toThrow(/not the one prepared/);
  });

  it("puts a prepared transfer on a new blockhash and changes nothing else", async () => {
    const { from, to } = await wallets();
    const rpc = fakeRpc(new Set([await usdcAccountOf(to)]));
    const prepared = await prepareUsdcTransfer(rpc, { from, to, units: 5n, memo: "coo_1", feePayer: to });
    const next = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
    const renewed = await renewTransaction(
      { call: async () => ({ value: { blockhash: next, lastValidBlockHeight: 450 } }) },
      prepared.unsignedTransaction,
    );
    expect(renewed).toMatchObject({ recentBlockhash: next, lastValidBlockHeight: 450n });
    const read = (hex: string) => {
      const transaction = getTransactionDecoder().decode(Buffer.from(hex, "hex"));
      const { lifetimeToken, ...rest } = getCompiledTransactionMessageDecoder().decode(
        transaction.messageBytes,
      ) as { lifetimeToken: string };
      return { lifetimeToken, rest, signatures: transaction.signatures };
    };
    const [before, after] = [read(prepared.unsignedTransaction), read(renewed.unsignedTransaction)];
    expect(before.lifetimeToken).toBe(BLOCKHASH);
    expect(after.lifetimeToken).toBe(next);
    expect(after.rest).toEqual(before.rest);
    expect(after.signatures).toEqual(before.signatures);
  });

  it("tells a transaction that waited too long from any other refusal", async () => {
    const answering = (message: string) =>
      createSolanaRpc(
        "https://rpc.example",
        (async () => new Response(JSON.stringify({ error: { message } }))) as typeof fetch,
      ).call("sendTransaction", []);
    await expect(answering("Transaction simulation failed: Blockhash not found")).rejects.toMatchObject({
      code: "expired",
    });
    await expect(answering("Node is behind")).rejects.toMatchObject({ code: "rejected" });
    const unreachable = createSolanaRpc(
      "https://rpc.example",
      (async () => new Response("bad gateway", { status: 502 })) as typeof fetch,
    ).call("sendTransaction", []);
    await expect(unreachable, "No answer is not a refusal: it may have gone out").rejects.toMatchObject({
      code: "rpc",
    });
  });

  it("reads whether a signature landed, failed, or expired", async () => {
    const rpc = (status: unknown, height = 10): SolanaRpc => ({
      async call(method) {
        if (method === "getSignatureStatuses") return { value: [status] };
        if (method === "getBlockHeight") return height;
        throw new Error(method);
      },
    });
    expect((await signatureState(rpc({ err: null, confirmationStatus: "confirmed" }), "s", 20n)).state).toBe(
      "confirmed",
    );
    expect((await signatureState(rpc({ err: { InstructionError: [0, "x"] } }), "s", 20n)).state).toBe(
      "failed",
    );
    expect((await signatureState(rpc({ err: null, confirmationStatus: "processed" }), "s", 20n)).state).toBe(
      "pending",
    );
    expect((await signatureState(rpc(null, 10), "s", 20n)).state).toBe("pending");
    expect((await signatureState(rpc(null, 30), "s", 20n)).state).toBe("failed");
  });
});

describe("broadcast", () => {
  const noWait = async () => {};
  const scripted = (answers: Array<Error | "ok">) => {
    const calls: string[] = [];
    const rpc = {
      async call(method: string) {
        calls.push(method);
        const next = answers.shift() ?? "ok";
        if (next !== "ok") throw next;
        return "sig";
      },
    };
    return { rpc, calls };
  };

  it("sends the same bytes again when the RPC answers busy, and stops once it is taken", async () => {
    const { rpc, calls } = scripted([new SolanaError("Solana RPC answered 500", "rpc"), "ok"]);
    await broadcast(rpc, "wire", { sleep: noWait });
    expect(calls).toEqual(["sendTransaction", "sendTransaction"]);
  });

  it("tries a dropped connection again too", async () => {
    const { rpc, calls } = scripted([new TypeError("fetch failed"), "ok"]);
    await broadcast(rpc, "wire", { sleep: noWait });
    expect(calls).toHaveLength(2);
  });

  it("uses the fallback RPC for the last try", async () => {
    const busy = () => new SolanaError("Solana RPC answered 500", "rpc");
    const main = scripted([busy(), busy(), busy()]);
    const fallback = scripted(["ok"]);
    await broadcast(main.rpc, "wire", { fallback: fallback.rpc, sleep: noWait });
    expect(main.calls).toHaveLength(2);
    expect(fallback.calls).toHaveLength(1);
  });

  it("gives up after the last try and says why", async () => {
    const busy = () => new SolanaError("Solana RPC answered 503", "rpc");
    const { rpc, calls } = scripted([busy(), busy(), busy()]);
    await expect(broadcast(rpc, "wire", { sleep: noWait })).rejects.toThrow("Solana RPC answered 503");
    expect(calls).toHaveLength(3);
  });

  it("never retries a refusal", async () => {
    const { rpc, calls } = scripted([new SolanaError("Blockhash not found", "expired")]);
    await expect(broadcast(rpc, "wire", { sleep: noWait })).rejects.toMatchObject({ code: "expired" });
    expect(calls).toHaveLength(1);
  });

  it("treats already processed as sent", async () => {
    const { rpc } = scripted([new SolanaError("Transaction already been processed", "rejected")]);
    await expect(broadcast(rpc, "wire", { sleep: noWait })).resolves.toBeUndefined();
  });
});
