import { TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import {
  MEMO_PROGRAM,
  USDC_MINT,
  createSolanaRpc,
  feePayerFromKey,
  openUsdcAccount,
  prepareUsdcTransfer,
  sendTreasuryUsdc,
  usdcAccountReady,
  usdcBalance,
  type FeePayer,
  type SolanaRpc,
  type UnsignedSolanaTransaction,
} from "./solana";
import {
  SOL_SEND_TYPE,
  agentPolicyBody,
  agentUserBody,
  createTurnkeyClient,
  revokeAgentBody,
  type ApiKey,
  type OwnerActivityResult,
  type PasskeyAttestation,
  type SendStatus,
  type StampedRequest,
  type TurnkeyClient,
} from "./turnkey";

export { SolanaError, USDC_DECIMALS, USDC_MINT, prepareUsdcAccount, usdcAccountOf } from "./solana";
export { TurnkeyError, generateAgentKey } from "./turnkey";
export type { ApiKey, OwnerActivityResult, PasskeyAttestation, SendStatus, StampedRequest } from "./turnkey";

export type Wallet = { subOrganizationId: string; walletId: string; address: string };

export type PreparedTransfer = UnsignedSolanaTransaction;

export interface WalletService {
  createWallet(input: { userId: string; attestation: PasskeyAttestation }): Promise<Wallet>;
  getBalance(wallet: Wallet): Promise<bigint>;
  prepareUsdcTransfer(input: {
    from: Wallet;
    to: string;
    units: bigint;
    memo?: string;
  }): Promise<PreparedTransfer>;
  // Turnkey answers with a status id; the Solana signature is known once sendStatus reports it.
  sendSponsored(wallet: Wallet, stamped: StampedRequest): Promise<{ sendTransactionStatusId: string }>;
  sendStatus(wallet: Wallet, sendTransactionStatusId: string): Promise<SendStatus>;
  // fliq's fee payer opens each wallet's USDC account, so the wallet can receive. Null without a fee payer key.
  feePayerAddress(): Promise<string | null>;
  usdcAccountReady(wallet: Wallet): Promise<boolean>;
  openUsdcAccount(wallet: Wallet): Promise<string>;
  // An agent is a Turnkey user on the owner's wallet with an ALLOW policy. The parent organisation cannot change a
  // sub-organisation, so each step is a body the owner's passkey stamps and fliq only relays (docs/adr/0002).
  agentUserBody(wallet: Wallet, agentName: string, publicKey: string): string;
  agentPolicyBody(wallet: Wallet, agentUserId: string, perPaymentCapUnits: bigint): string;
  revokeAgentBody(wallet: Wallet, agentUserId: string): string;
  relayOwnerActivity(wallet: Wallet, stamped: StampedRequest): Promise<OwnerActivityResult>;
  agentSend(
    wallet: Wallet,
    agentKey: ApiKey,
    transfer: PreparedTransfer,
  ): Promise<{ sendTransactionStatusId: string }>;
  // Used only by the one-time vault migration: USDC from fliq's own fee-payer wallet.
  treasurySend(to: string, units: bigint, memo?: string): Promise<string>;
}

export type WalletConfig = {
  organizationId: string;
  apiPublicKey: string;
  apiPrivateKey: string;
  solanaRpcUrl: string;
  feePayerKey: string | null;
};

const REQUIRED = {
  organizationId: "TURNKEY_ORGANIZATION_ID",
  apiPublicKey: "TURNKEY_API_PUBLIC_KEY",
  apiPrivateKey: "TURNKEY_API_PRIVATE_KEY",
  solanaRpcUrl: "SOLANA_RPC_URL",
} as const;

// Read only behind FLIQ_SOLANA_WALLETS, so production without the flag needs none of these set.
export function walletConfigFrom(env: NodeJS.ProcessEnv, solanaWallets: boolean): WalletConfig | null {
  if (!solanaWallets) return null;
  const missing = Object.values(REQUIRED).filter((name) => !env[name]?.trim());
  if (missing.length > 0) throw new Error(`FLIQ_SOLANA_WALLETS is on but ${missing.join(", ")} is not set`);
  return {
    organizationId: env[REQUIRED.organizationId]!.trim(),
    apiPublicKey: env[REQUIRED.apiPublicKey]!.trim(),
    apiPrivateKey: env[REQUIRED.apiPrivateKey]!.trim(),
    solanaRpcUrl: env[REQUIRED.solanaRpcUrl]!.trim(),
    feePayerKey: env.FLIQ_SOLANA_FEE_PAYER_KEY?.trim() || null,
  };
}

export function createWalletService(
  config: WalletConfig,
  deps: { fetch?: typeof fetch; now?: () => number; turnkey?: TurnkeyClient; rpc?: SolanaRpc } = {},
): WalletService {
  const turnkey =
    deps.turnkey ??
    createTurnkeyClient({
      organizationId: config.organizationId,
      apiKey: { publicKey: config.apiPublicKey, privateKey: config.apiPrivateKey },
      fetch: deps.fetch,
      now: deps.now,
    });
  const rpc = deps.rpc ?? createSolanaRpc(config.solanaRpcUrl, deps.fetch);
  const now = deps.now ?? Date.now;
  let feePayer: Promise<FeePayer> | null = null;
  const payer = (): Promise<FeePayer> => {
    if (!config.feePayerKey) throw new Error("FLIQ_SOLANA_FEE_PAYER_KEY is not set");
    feePayer ??= feePayerFromKey(config.feePayerKey);
    return feePayer;
  };

  return {
    async createWallet({ userId, attestation }) {
      return turnkey.createSubOrganization({ name: userId, userName: userId, passkey: attestation });
    },
    getBalance: (wallet) => usdcBalance(rpc, wallet.address),
    prepareUsdcTransfer: ({ from, to, units, memo }) =>
      prepareUsdcTransfer(rpc, { from: from.address, to, units, memo }),
    sendSponsored: (wallet, stamped) => turnkey.relaySolSend(stamped, wallet.subOrganizationId),
    sendStatus: (wallet, id) => turnkey.sendStatus(wallet.subOrganizationId, id),
    feePayerAddress: async () => (config.feePayerKey ? (await payer()).address : null),
    usdcAccountReady: (wallet) => usdcAccountReady(rpc, wallet.address),
    openUsdcAccount: async (wallet) => openUsdcAccount(rpc, await payer(), wallet.address),
    agentUserBody: (wallet, agentName, publicKey) =>
      agentUserBody({
        subOrganizationId: wallet.subOrganizationId,
        agentName,
        publicKey,
        timestampMs: now(),
      }),
    agentPolicyBody: (wallet, agentUserId, capUnits) =>
      agentPolicyBody({
        subOrganizationId: wallet.subOrganizationId,
        agentUserId,
        owner: wallet.address,
        mint: USDC_MINT,
        capUnits,
        programs: [TOKEN_PROGRAM_ADDRESS, MEMO_PROGRAM],
        timestampMs: now(),
      }),
    revokeAgentBody: (wallet, agentUserId) =>
      revokeAgentBody({ subOrganizationId: wallet.subOrganizationId, agentUserId, timestampMs: now() }),
    relayOwnerActivity: (wallet, stamped) => turnkey.relayOwnerActivity(stamped, wallet.subOrganizationId),
    agentSend: (wallet, agentKey, transfer) =>
      turnkey.agentSolSend(
        JSON.stringify({
          type: SOL_SEND_TYPE,
          timestampMs: String(now()),
          organizationId: wallet.subOrganizationId,
          parameters: {
            unsignedTransaction: transfer.unsignedTransaction,
            signWiths: transfer.signWiths,
            sponsor: true,
            caip2: transfer.caip2,
            recentBlockhash: transfer.recentBlockhash,
          },
        }),
        agentKey,
      ),
    treasurySend: async (to, units, memo) =>
      sendTreasuryUsdc(rpc, await payer(), { to, units, ...(memo ? { memo } : {}) }),
  };
}
