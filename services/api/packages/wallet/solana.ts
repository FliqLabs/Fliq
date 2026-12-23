import {
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  createKeyPairFromBytes,
  createNoopSigner,
  createTransactionMessage,
  getAddressFromPublicKey,
  getBase58Encoder,
  getBase64EncodedWireTransaction,
  getCompiledTransactionMessageDecoder,
  getCompiledTransactionMessageEncoder,
  getSignatureFromTransaction,
  getTransactionDecoder,
  getTransactionEncoder,
  pipe,
  signTransaction,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type Blockhash,
  type Instruction,
} from "@solana/kit";
import {
  TOKEN_PROGRAM_ADDRESS,
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstruction,
  getTransferCheckedInstruction,
} from "@solana-program/token";

// Circle's published Solana mainnet USDC mint (developers.circle.com/stablecoins/usdc-contract-addresses, 11 Dec 2026).
export const USDC_MINT = address("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
export const USDC_DECIMALS = 6;
export const SOLANA_MAINNET = "solana:mainnet";
const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
export const MEMO_PROGRAM = address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

export class SolanaError extends Error {
  constructor(
    message: string,
    // expired: Solana no longer knows the blockhash, so the transaction was refused and can never land.
    readonly code:
      | "rpc"
      | "expired"
      // rejected: the RPC answered with an error, so the transaction was not sent on (a failed preflight, a bad signature).
      | "rejected"
      | "no_usdc_account"
      | "invalid_amount"
      | "invalid_address"
      | "invalid_key",
  ) {
    super(message);
    this.name = "SolanaError";
  }
}

export type SolanaRpc = { call(method: string, params: unknown[]): Promise<unknown> };

export type UnsignedSolanaTransaction = {
  unsignedTransaction: string;
  signWiths: string[];
  caip2: typeof SOLANA_MAINNET;
  recentBlockhash: string;
  lastValidBlockHeight: bigint;
};

export function createSolanaRpc(url: string, doFetch: typeof fetch = fetch): SolanaRpc {
  let id = 0;
  return {
    async call(method, params) {
      id += 1;
      const response = await doFetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      });
      if (!response.ok) throw new SolanaError(`Solana RPC answered ${response.status}`, "rpc");
      const reply = (await response.json()) as { result?: unknown; error?: { message?: string } };
      if (reply.error) {
        const message = reply.error.message ?? "Solana RPC error";
        throw new SolanaError(message, /blockhash not found/i.test(message) ? "expired" : "rejected");
      }
      return reply.result;
    },
  };
}

export async function usdcAccountOf(owner: string): Promise<Address> {
  const [ata] = await findAssociatedTokenPda({
    owner: toAddress(owner),
    mint: USDC_MINT,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });
  return ata;
}

// Summed over every USDC account the owner has, so USDC sent to a non-associated account still counts.
export async function usdcBalance(rpc: SolanaRpc, owner: string): Promise<bigint> {
  const result = (await rpc.call("getTokenAccountsByOwner", [
    toAddress(owner),
    { mint: USDC_MINT },
    { encoding: "jsonParsed", commitment: "confirmed" },
  ])) as { value?: { account: { data: { parsed: { info: { tokenAmount: { amount: string } } } } } }[] };
  return (result.value ?? []).reduce(
    (sum, item) => sum + BigInt(item.account.data.parsed.info.tokenAmount.amount),
    0n,
  );
}

// fliq's fee payer pays the network fee, so the sender's wallet needs no SOL and Turnkey needs no gas sponsorship:
// the user's passkey signs only the transfer (docs/adr/0002). Without feePayer the sender pays its own fee.
// The recipient's USDC account must exist, unless openAccount lets the fee payer open it in the same transaction. A
// sender paying its own fee may open it only when named as feePayer too: fliq's treasury is, a user's wallet never.
export async function prepareUsdcTransfer(
  rpc: SolanaRpc,
  input: {
    from: string;
    to: string;
    units: bigint;
    memo?: string;
    feePayer?: string;
    openAccount?: boolean;
    // fliq's charge for the send, moved to this wallet in the same transaction. Its USDC account must exist.
    fee?: { to: string; units: bigint };
  },
): Promise<UnsignedSolanaTransaction> {
  if (input.units <= 0n) throw new SolanaError("The amount must be above zero", "invalid_amount");
  if (input.fee && input.fee.units < 0n)
    throw new SolanaError("The fee must not be negative", "invalid_amount");
  const from = toAddress(input.from);
  const to = toAddress(input.to);
  const payer = input.feePayer ? toAddress(input.feePayer) : from;
  const destination = await usdcAccountOf(to);
  const instructions: Instruction[] = [];
  if (!(await accountExists(rpc, destination))) {
    if (!input.openAccount || (payer === from && input.feePayer === undefined))
      throw new SolanaError("The recipient has no USDC account yet", "no_usdc_account");
    instructions.push(
      getCreateAssociatedTokenIdempotentInstruction({
        payer: createNoopSigner(payer),
        ata: destination,
        owner: to,
        mint: USDC_MINT,
      }),
    );
  }
  instructions.push(
    getTransferCheckedInstruction({
      source: await usdcAccountOf(from),
      mint: USDC_MINT,
      destination,
      // A signer, not a bare address: with fliq paying the fee the sender is no longer the fee payer.
      authority: createNoopSigner(from),
      amount: input.units,
      decimals: USDC_DECIMALS,
    }),
  );
  if (input.fee && input.fee.units > 0n)
    instructions.push(
      getTransferCheckedInstruction({
        source: await usdcAccountOf(from),
        mint: USDC_MINT,
        destination: await usdcAccountOf(toAddress(input.fee.to)),
        authority: createNoopSigner(from),
        amount: input.fee.units,
        decimals: USDC_DECIMALS,
      }),
    );
  if (input.memo) instructions.push(memoInstruction(input.memo));
  return compile(rpc, payer, instructions, from);
}

export async function prepareUsdcAccount(
  rpc: SolanaRpc,
  input: { payer: string; owner: string },
): Promise<UnsignedSolanaTransaction> {
  const payer = toAddress(input.payer);
  const owner = toAddress(input.owner);
  const instruction = getCreateAssociatedTokenIdempotentInstruction({
    payer: createNoopSigner(payer),
    ata: await usdcAccountOf(owner),
    owner,
    mint: USDC_MINT,
  });
  return compile(rpc, payer, [instruction]);
}

export type FeePayer = { address: Address; keyPair: CryptoKeyPair };

// FLIQ_SOLANA_FEE_PAYER_KEY: the 64-byte secret key as solana-keygen writes it (a JSON array) or in base58.
export async function feePayerFromKey(secret: string): Promise<FeePayer> {
  const text = secret.trim();
  let bytes: Uint8Array;
  try {
    bytes = text.startsWith("[")
      ? Uint8Array.from(JSON.parse(text) as number[])
      : new Uint8Array(getBase58Encoder().encode(text) as Uint8Array);
  } catch {
    throw new SolanaError("The fee payer key is not a Solana secret key", "invalid_key");
  }
  if (bytes.length !== 64) throw new SolanaError("The fee payer key must be 64 bytes", "invalid_key");
  const keyPair = await createKeyPairFromBytes(bytes);
  return { address: await getAddressFromPublicKey(keyPair.publicKey), keyPair };
}

export async function usdcAccountReady(rpc: SolanaRpc, owner: string): Promise<boolean> {
  return accountExists(rpc, await usdcAccountOf(owner));
}

// Signed by fliq's fee payer alone and sent straight to Solana: it pays the rent, the owner signs nothing.
export async function openUsdcAccount(rpc: SolanaRpc, payer: FeePayer, owner: string): Promise<string> {
  const prepared = await prepareUsdcAccount(rpc, { payer: payer.address, owner });
  return signAndSend(rpc, payer, prepared.unsignedTransaction);
}

// A USDC transfer out of fliq's own fee-payer wallet, used only by the one-time vault migration.
export async function sendTreasuryUsdc(
  rpc: SolanaRpc,
  payer: FeePayer,
  input: { to: string; units: bigint; memo?: string },
): Promise<string> {
  // The treasury pays the rent for a wallet that has never held dollars, such as one made by moving from the vault.
  const prepared = await prepareUsdcTransfer(rpc, {
    from: payer.address,
    feePayer: payer.address,
    openAccount: true,
    ...input,
  });
  return signAndSend(rpc, payer, prepared.unsignedTransaction);
}

// Signed and not sent, so the signature can be stored before anything reaches Solana (the vault autopay).
export async function signTreasuryUsdc(
  rpc: SolanaRpc,
  payer: FeePayer,
  input: { to: string; units: bigint; memo: string },
): Promise<{ signature: string; wire: string; lastValidBlockHeight: bigint }> {
  const prepared = await prepareUsdcTransfer(rpc, {
    from: payer.address,
    feePayer: payer.address,
    openAccount: true,
    ...input,
  });
  const transaction = getTransactionDecoder().decode(Buffer.from(prepared.unsignedTransaction, "hex"));
  const signed = await signTransaction([payer.keyPair], transaction);
  return {
    signature: getSignatureFromTransaction(signed),
    wire: getBase64EncodedWireTransaction(signed),
    lastValidBlockHeight: prepared.lastValidBlockHeight,
  };
}

// The newest successful transaction of the treasury carrying exactly this memo. Solana lists memos as "[len] text",
// several joined by "; ".
export async function findMemoSignature(
  rpc: SolanaRpc,
  account: string,
  memo: string,
): Promise<string | null> {
  const rows = (await rpc.call("getSignaturesForAddress", [
    toAddress(account),
    { limit: 1000, commitment: "confirmed" },
  ])) as { signature: string; err: unknown; memo: string | null }[];
  const carries = (text: string | null) =>
    (text ?? "").split("; ").some((part) => part.replace(/^\[\d+\] /, "") === memo);
  return rows.find((row) => row.err === null && carries(row.memo))?.signature ?? null;
}

async function signAndSend(rpc: SolanaRpc, payer: FeePayer, unsignedHex: string): Promise<string> {
  const transaction = getTransactionDecoder().decode(Buffer.from(unsignedHex, "hex"));
  const signed = await signTransaction([payer.keyPair], transaction);
  const wire = getBase64EncodedWireTransaction(signed);
  const signature = await rpc.call("sendTransaction", [
    wire,
    { encoding: "base64", preflightCommitment: "confirmed" },
  ]);
  if (typeof signature !== "string") throw new SolanaError("Solana returned no signature", "rpc");
  return signature;
}

export async function compile(
  rpc: SolanaRpc,
  feePayer: Address,
  instructions: Instruction[],
  signer: Address = feePayer,
): Promise<UnsignedSolanaTransaction> {
  const { value } = (await rpc.call("getLatestBlockhash", [{ commitment: "confirmed" }])) as {
    value: { blockhash: string; lastValidBlockHeight: number };
  };
  const lifetime = {
    blockhash: value.blockhash as Blockhash,
    lastValidBlockHeight: BigInt(value.lastValidBlockHeight),
  };
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(feePayer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(lifetime, m),
    (m) => appendTransactionMessageInstructions(instructions, m),
  );
  const bytes = getTransactionEncoder().encode(compileTransaction(message));
  return {
    unsignedTransaction: Buffer.from(bytes as Uint8Array).toString("hex"),
    signWiths: [signer],
    caip2: SOLANA_MAINNET,
    recentBlockhash: value.blockhash,
    lastValidBlockHeight: lifetime.lastValidBlockHeight,
  };
}

// The user's wallet signed (through Turnkey) the exact transaction fliq prepared; fliq's fee payer adds its signature.
// Any change to the message is refused, so the fee payer never signs anything fliq did not build. Nothing is sent here:
// the caller stores the signature first, so a send whose reply is lost can still be found on chain.
export async function coSign(
  payer: FeePayer,
  input: { unsignedTransaction: string; signedTransaction: string },
): Promise<{ signature: string; wire: string }> {
  const decoder = getTransactionDecoder();
  const unsigned = decoder.decode(Buffer.from(input.unsignedTransaction, "hex"));
  const fromUser = decoder.decode(wireBytes(input.signedTransaction));
  if (
    Buffer.compare(
      Buffer.from(unsigned.messageBytes as unknown as Uint8Array),
      Buffer.from(fromUser.messageBytes as unknown as Uint8Array),
    ) !== 0
  )
    throw new SolanaError("The signed transaction is not the one prepared", "rpc");
  const signed = await signTransaction([payer.keyPair], fromUser);
  return { signature: getSignatureFromTransaction(signed), wire: getBase64EncodedWireTransaction(signed) };
}

// Sending the same signed bytes twice is safe: Solana runs a signature once. "Already processed" means it ran.
// One busy answer from the RPC (a 500 or 429, or a dropped connection) is not a refusal, so the same bytes go out
// again, the last try through the fallback RPC when there is one. A real refusal (expired, rejected) is never retried.
export const BROADCAST_PAUSES_MS = [250, 750] as const;

export async function broadcast(
  rpc: SolanaRpc,
  wire: string,
  options: { fallback?: SolanaRpc; pausesMs?: readonly number[]; sleep?: (ms: number) => Promise<void> } = {},
): Promise<void> {
  const pauses = options.pausesMs ?? BROADCAST_PAUSES_MS;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 0; ; attempt += 1) {
    const last = attempt === pauses.length;
    const via = last && options.fallback ? options.fallback : rpc;
    try {
      await via.call("sendTransaction", [wire, { encoding: "base64", preflightCommitment: "confirmed" }]);
      return;
    } catch (error) {
      if (error instanceof SolanaError && /already (been )?processed/i.test(error.message)) return;
      const busy = !(error instanceof SolanaError) || error.code === "rpc";
      if (!busy || last) throw error;
      await sleep(pauses[attempt]!);
    }
  }
}

export async function sendCoSigned(
  rpc: SolanaRpc,
  payer: FeePayer,
  input: { unsignedTransaction: string; signedTransaction: string },
): Promise<string> {
  const { signature, wire } = await coSign(payer, input);
  await broadcast(rpc, wire);
  return signature;
}

// A transaction is good for 150 blocks, about 30 seconds when blocks come fast (17 Dec), which is less than a person may
// take on Confirm. This is the same transaction, byte for byte, on a new blockhash.
export async function renewTransaction(
  rpc: SolanaRpc,
  unsignedTransaction: string,
): Promise<
  Pick<UnsignedSolanaTransaction, "unsignedTransaction" | "recentBlockhash" | "lastValidBlockHeight">
> {
  const { value } = (await rpc.call("getLatestBlockhash", [{ commitment: "confirmed" }])) as {
    value: { blockhash: string; lastValidBlockHeight: number };
  };
  const transaction = getTransactionDecoder().decode(Buffer.from(unsignedTransaction, "hex"));
  const message = getCompiledTransactionMessageDecoder().decode(transaction.messageBytes);
  const messageBytes = getCompiledTransactionMessageEncoder().encode({
    ...message,
    lifetimeToken: value.blockhash,
  } as typeof message) as typeof transaction.messageBytes;
  const bytes = getTransactionEncoder().encode({ ...transaction, messageBytes });
  return {
    unsignedTransaction: Buffer.from(bytes as Uint8Array).toString("hex"),
    recentBlockhash: value.blockhash,
    lastValidBlockHeight: BigInt(value.lastValidBlockHeight),
  };
}

export type LandedState = "confirmed" | "failed" | "pending";

// Confirmed once Solana confirms it; failed if it errored, or if it never landed before its blockhash expired.
export async function signatureState(
  rpc: SolanaRpc,
  signature: string,
  lastValidBlockHeight: bigint,
): Promise<{ state: LandedState; error: string | null }> {
  const result = (await rpc.call("getSignatureStatuses", [
    [signature],
    { searchTransactionHistory: true },
  ])) as {
    value?: ({ err: unknown; confirmationStatus?: string } | null)[];
  };
  const status = result.value?.[0] ?? null;
  if (status?.err) return { state: "failed", error: JSON.stringify(status.err).slice(0, 200) };
  if (status && ["confirmed", "finalized"].includes(status.confirmationStatus ?? ""))
    return { state: "confirmed", error: null };
  if (status) return { state: "pending", error: null };
  const height = (await rpc.call("getBlockHeight", [{ commitment: "confirmed" }])) as number;
  if (BigInt(height) > lastValidBlockHeight) return { state: "failed", error: "expired before it landed" };
  return { state: "pending", error: null };
}

// A token account's address pasted as a wallet: USDC sent to an account it owns would be lost.
export async function isTokenAccount(rpc: SolanaRpc, value: string): Promise<boolean> {
  const result = (await rpc.call("getAccountInfo", [
    toAddress(value),
    { encoding: "base64", commitment: "confirmed" },
  ])) as { value: { owner?: string } | null };
  const owner = result.value?.owner;
  return owner === TOKEN_PROGRAM_ADDRESS || owner === TOKEN_2022_PROGRAM;
}

export function isSolanaAddress(value: string): boolean {
  try {
    address(value);
    return true;
  } catch {
    return false;
  }
}

function wireBytes(value: string): Uint8Array {
  return /^[0-9a-f]+$/i.test(value) ? Buffer.from(value, "hex") : Buffer.from(value, "base64");
}

export async function accountExists(rpc: SolanaRpc, account: Address): Promise<boolean> {
  const result = (await rpc.call("getAccountInfo", [
    account,
    { encoding: "base64", commitment: "confirmed" },
  ])) as { value: unknown };
  return result.value !== null && result.value !== undefined;
}

function memoInstruction(memo: string): Instruction {
  return { programAddress: MEMO_PROGRAM, data: new TextEncoder().encode(memo) };
}

function toAddress(value: string): Address {
  try {
    return address(value);
  } catch {
    throw new SolanaError("Not a Solana address", "invalid_address");
  }
}
