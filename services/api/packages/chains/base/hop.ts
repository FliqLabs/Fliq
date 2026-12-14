import { createPublicClient, encodeFunctionData, http, keccak256, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { base } from "viem/chains";
import { BASE_CHAIN_ID, BASE_USDC, burnCalldata, ERC20_ABI, TOKEN_MESSENGER_V2, type Burn } from "./cctp";

export type SignedTx = { hash: Hex; raw: Hex };
export type ReceiptStatus = "pending" | "success" | "reverted";

// fliq's Base address that Paycrest pays USDC into and that burns it towards Solana a few seconds later.
export interface BaseHop {
  readonly address: string;
  usdcBalance(): Promise<bigint>;
  allowance(): Promise<bigint>;
  // Approves TokenMessengerV2 to burn up to units and waits until the approval is mined.
  approve(units: bigint): Promise<void>;
  // The next nonce, counting transactions still in the mempool.
  nonce(): Promise<number>;
  signBurn(burn: Burn, nonce: number): Promise<SignedTx>;
  broadcast(raw: Hex): Promise<void>;
  receipt(hash: Hex): Promise<ReceiptStatus>;
}

const PRIVATE_KEY = /^(0x)?[0-9a-fA-F]{64}$/;
const ALREADY_SENT = /already known|known transaction|nonce too low/i;

export function createBaseHop(options: { privateKey: string; rpcUrl: string }): BaseHop {
  const key = options.privateKey.trim();
  if (!PRIVATE_KEY.test(key)) throw new Error("FLIQ_BASE_HOP_KEY must be a 32-byte hex private key");
  const account = privateKeyToAccount((key.startsWith("0x") ? key : `0x${key}`) as Hex);
  const client = createPublicClient({ chain: base, transport: http(options.rpcUrl) });

  async function fees() {
    const estimate = await client.estimateFeesPerGas();
    // Base fees are cents; a generous cap keeps a signed burn valid if the base fee rises before it is mined.
    return { maxFeePerGas: estimate.maxFeePerGas * 3n, maxPriorityFeePerGas: estimate.maxPriorityFeePerGas };
  }

  async function sign(to: Hex, data: Hex, nonce: number): Promise<SignedTx> {
    const gas = await client.estimateGas({ account: account.address, to, data });
    const raw = await account.signTransaction({
      type: "eip1559",
      chainId: BASE_CHAIN_ID,
      to,
      data,
      nonce,
      gas: (gas * 12n) / 10n,
      ...(await fees()),
    });
    return { hash: keccak256(raw), raw };
  }

  return {
    address: account.address,

    usdcBalance: () =>
      client.readContract({
        address: BASE_USDC,
        abi: ERC20_ABI,
        functionName: "balanceOf",
        args: [account.address],
      }),

    allowance: () =>
      client.readContract({
        address: BASE_USDC,
        abi: ERC20_ABI,
        functionName: "allowance",
        args: [account.address, TOKEN_MESSENGER_V2],
      }),

    async approve(units) {
      const data = encodeFunctionData({
        abi: ERC20_ABI,
        functionName: "approve",
        args: [TOKEN_MESSENGER_V2, units],
      });
      const nonce = await client.getTransactionCount({ address: account.address, blockTag: "pending" });
      const signed = await sign(BASE_USDC, data, nonce);
      await client.sendRawTransaction({ serializedTransaction: signed.raw });
      const receipt = await client.waitForTransactionReceipt({ hash: signed.hash, timeout: 60_000 });
      if (receipt.status !== "success") throw new Error("USDC approval for CCTP reverted");
    },

    nonce: () => client.getTransactionCount({ address: account.address, blockTag: "pending" }),

    signBurn: (burn, nonce) => sign(TOKEN_MESSENGER_V2, burnCalldata(burn), nonce),

    async broadcast(raw) {
      try {
        await client.sendRawTransaction({ serializedTransaction: raw });
      } catch (error) {
        if (!ALREADY_SENT.test((error as Error).message)) throw error;
      }
    },

    async receipt(hash) {
      const receipt = await client.getTransactionReceipt({ hash }).catch((error: Error) => {
        if (error.name === "TransactionReceiptNotFoundError") return null;
        throw error;
      });
      if (!receipt) return "pending";
      return receipt.status === "success" ? "success" : "reverted";
    },
  };
}
