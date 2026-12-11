import {
  createSolanaRpc,
  prepareUsdcTransfer,
  usdcBalance,
  type SolanaRpc,
  type UnsignedSolanaTransaction,
} from "./solana";
import {
  createTurnkeyClient,
  type PasskeyAttestation,
  type SendStatus,
  type StampedRequest,
  type TurnkeyClient,
} from "./turnkey";

export { SolanaError, USDC_DECIMALS, USDC_MINT, prepareUsdcAccount } from "./solana";
export { TurnkeyError } from "./turnkey";
export type { PasskeyAttestation, SendStatus, StampedRequest } from "./turnkey";

export type Wallet = { subOrganizationId: string; walletId: string; address: string };

export type PreparedTransfer = UnsignedSolanaTransaction;

export type AgentSigner = { userId: string; perPaymentCapUnits: bigint };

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
  createAgentSigner(input: {
    wallet: Wallet;
    perPaymentCapUnits: bigint;
    approval: StampedRequest;
  }): Promise<AgentSigner>;
}

export type WalletConfig = {
  organizationId: string;
  apiPublicKey: string;
  apiPrivateKey: string;
  solanaRpcUrl: string;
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

  return {
    async createWallet({ userId, attestation }) {
      return turnkey.createSubOrganization({ name: userId, userName: userId, passkey: attestation });
    },
    getBalance: (wallet) => usdcBalance(rpc, wallet.address),
    prepareUsdcTransfer: ({ from, to, units, memo }) =>
      prepareUsdcTransfer(rpc, { from: from.address, to, units, memo }),
    sendSponsored: (wallet, stamped) => turnkey.relaySolSend(stamped, wallet.subOrganizationId),
    sendStatus: (wallet, id) => turnkey.sendStatus(wallet.subOrganizationId, id),
    async createAgentSigner() {
      throw new Error("createAgentSigner is not implemented yet");
    },
  };
}
