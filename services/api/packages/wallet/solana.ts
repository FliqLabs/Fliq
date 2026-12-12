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
export const MEMO_PROGRAM = address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

export class SolanaError extends Error {
  constructor(
    message: string,
    readonly code: "rpc" | "no_usdc_account" | "invalid_amount" | "invalid_address" | "invalid_key",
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
      if (reply.error) throw new SolanaError(reply.error.message ?? "Solana RPC error", "rpc");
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

// The recipient's USDC account must already exist: the sender's wallet holds no SOL for rent, and Turnkey only
// sponsors rent on Enterprise, so fliq's own fee payer creates accounts with prepareUsdcAccount (docs/adr/0002).
export async function prepareUsdcTransfer(
  rpc: SolanaRpc,
  input: { from: string; to: string; units: bigint; memo?: string },
): Promise<UnsignedSolanaTransaction> {
  if (input.units <= 0n) throw new SolanaError("The amount must be above zero", "invalid_amount");
  const from = toAddress(input.from);
  const destination = await usdcAccountOf(input.to);
  if (!(await accountExists(rpc, destination)))
    throw new SolanaError("The recipient has no USDC account yet", "no_usdc_account");
  const instructions: Instruction[] = [
    getTransferCheckedInstruction({
      source: await usdcAccountOf(from),
      mint: USDC_MINT,
      destination,
      authority: from,
      amount: input.units,
      decimals: USDC_DECIMALS,
    }),
  ];
  if (input.memo) instructions.push(memoInstruction(input.memo));
  return compile(rpc, from, instructions);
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
  const prepared = await prepareUsdcTransfer(rpc, { from: payer.address, ...input });
  return signAndSend(rpc, payer, prepared.unsignedTransaction);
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

async function compile(
  rpc: SolanaRpc,
  feePayer: Address,
  instructions: Instruction[],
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
    signWiths: [feePayer],
    caip2: SOLANA_MAINNET,
    recentBlockhash: value.blockhash,
    lastValidBlockHeight: lifetime.lastValidBlockHeight,
  };
}

async function accountExists(rpc: SolanaRpc, account: Address): Promise<boolean> {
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
