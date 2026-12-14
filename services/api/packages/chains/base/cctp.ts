import { getBase58Encoder } from "@solana/kit";
import { bytesToHex, encodeFunctionData, stringToHex, toHex, concat, type Hex } from "viem";

// Circle CCTP V2 on Base mainnet (developers.circle.com/cctp/references/contract-addresses and
// /stablecoins/usdc-contract-addresses, read 14 Dec 2026).
export const BASE_CHAIN_ID = 8453;
export const BASE_DOMAIN = 6;
export const SOLANA_DOMAIN = 5;
export const BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" as const;
export const TOKEN_MESSENGER_V2 = "0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d" as const;
export const FAST_FINALITY = 1000;
export const STANDARD_FINALITY = 2000;

const ZERO_BYTES32 = `0x${"00".repeat(32)}` as Hex;

export const ERC20_ABI = [
  {
    type: "function",
    name: "approve",
    stateMutability: "nonpayable",
    inputs: [
      { name: "spender", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    type: "function",
    name: "allowance",
    stateMutability: "view",
    inputs: [
      { name: "owner", type: "address" },
      { name: "spender", type: "address" },
    ],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
] as const;

export const TOKEN_MESSENGER_ABI = [
  {
    type: "function",
    name: "depositForBurnWithHook",
    stateMutability: "nonpayable",
    inputs: [
      { name: "amount", type: "uint256" },
      { name: "destinationDomain", type: "uint32" },
      { name: "mintRecipient", type: "bytes32" },
      { name: "burnToken", type: "address" },
      { name: "destinationCaller", type: "bytes32" },
      { name: "maxFee", type: "uint256" },
      { name: "minFinalityThreshold", type: "uint32" },
      { name: "hookData", type: "bytes" },
    ],
    outputs: [],
  },
] as const;

// Version 0 "cctp-forward" frame with no extra data: Circle mints on Solana for us. The recipient's USDC account
// must already exist, which fliq's fee payer guarantees before a top-up can be opened.
export const FORWARD_HOOK_DATA = concat([
  stringToHex("cctp-forward", { size: 24 }),
  toHex(0, { size: 4 }),
  toHex(0, { size: 4 }),
]);

// On Solana, mintRecipient is the recipient's USDC token account, not their wallet.
export function solanaRecipientBytes32(tokenAccount: string): Hex {
  const bytes = getBase58Encoder().encode(tokenAccount) as unknown as Uint8Array;
  if (bytes.length !== 32) throw new Error("A Solana address is 32 bytes");
  return bytesToHex(bytes);
}

export type Burn = { amount: bigint; tokenAccount: string; maxFee: bigint; finality: number };

export function burnCalldata(burn: Burn): Hex {
  return encodeFunctionData({
    abi: TOKEN_MESSENGER_ABI,
    functionName: "depositForBurnWithHook",
    args: [
      burn.amount,
      SOLANA_DOMAIN,
      solanaRecipientBytes32(burn.tokenAccount),
      BASE_USDC,
      ZERO_BYTES32,
      burn.maxFee,
      burn.finality,
      FORWARD_HOOK_DATA,
    ],
  });
}

export type CctpFee = { finality: number; minimumFeeBps: number; forwardFeeHigh: bigint };

// The most Circle may take: the protocol fee in basis points with a 20% buffer, as Circle's fee guide suggests,
// plus the forwarding fee's high estimate. Whatever is not used is minted to the recipient.
export function maxBridgeFee(amount: bigint, fee: CctpFee): bigint {
  const perMillion = BigInt(Math.round(fee.minimumFeeBps * 100));
  const protocol = ceilDiv(amount * perMillion, 1_000_000n);
  return ceilDiv(protocol * 120n, 100n) + fee.forwardFeeHigh;
}

function ceilDiv(a: bigint, b: bigint): bigint {
  return (a + b - 1n) / b;
}
