import { TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import {
  MEMO_PROGRAM,
  USDC_MINT,
  createSolanaRpc,
  feePayerFromKey,
  openUsdcAccount,
  isTokenAccount,
  prepareUsdcTransfer,
  renewTransaction,
  broadcast,
  coSign,
  sendTreasuryUsdc,
  signTreasuryUsdc,
  findMemoSignature,
  signatureState,
  usdcAccountReady,
  usdcBalance,
  type FeePayer,
  type LandedState,
  type SolanaRpc,
  type UnsignedSolanaTransaction,
} from "./solana";
import {
  SOL_SEND_TYPE,
  agentPolicyBody,
  agentUserBody,
  deviceKeyBody,
  createTurnkeyClient,
  revokeAgentBody,
  type ApiKey,
  type OwnerActivityResult,
  type PasskeyAttestation,
  type SendStatus,
  type StampedRequest,
  type TurnkeyClient,
} from "./turnkey";
import { SolanaError } from "./solana";

export {
  SolanaError,
  USDC_DECIMALS,
  USDC_MINT,
  isSolanaAddress,
  prepareUsdcAccount,
  usdcAccountOf,
} from "./solana";
export type { LandedState } from "./solana";
export { TurnkeyError, generateAgentKey, stampPublicKey } from "./turnkey";
export type { ApiKey, OwnerActivityResult, PasskeyAttestation, SendStatus, StampedRequest } from "./turnkey";

// What opens a new wallet: the passkey the phone just made, or a Google account's own phone key and id token.
export type WalletOpening =
  | { userId: string; attestation: PasskeyAttestation }
  | { userId: string; apiKey: { publicKey: string }; oauth: { oidcToken: string } };

export type Wallet = { subOrganizationId: string; walletId: string; address: string };

export type PreparedTransfer = UnsignedSolanaTransaction;

export interface WalletService {
  createWallet(input: WalletOpening): Promise<Wallet>;
  // Adds a Google account's new phone key to its wallet. Turnkey checks the id token itself.
  addGoogleKey(wallet: Wallet, input: { oidcToken: string; publicKey: string }): Promise<void>;
  getBalance(wallet: Wallet): Promise<bigint>;
  // fliq's fee payer pays the fee when a fee payer key is set. openAccount lets it open the recipient's USDC account.
  prepareUsdcTransfer(input: {
    from: Wallet;
    to: string;
    units: bigint;
    memo?: string;
    openAccount?: boolean;
    // fliq's charge for the send, paid to the treasury in the same transaction.
    feeUnits?: bigint;
  }): Promise<PreparedTransfer>;
  // The same transaction on a new blockhash, for one prepared a while ago and not signed yet.
  renew(
    unsignedTransaction: string,
  ): Promise<Pick<PreparedTransfer, "unsignedTransaction" | "recentBlockhash" | "lastValidBlockHeight">>;
  // True when fliq's fee payer pays fees: the passkey signs with sign_transaction and fliq co-signs and sends.
  paysFees(): boolean;
  // The passkey-stamped sign request goes to Turnkey; the signed transaction must match the prepared one.
  // Signed by both, not sent: the signature is known before anything reaches Solana.
  coSign(
    wallet: Wallet,
    stamped: StampedRequest,
    unsignedTransaction: string,
  ): Promise<{ signature: string; wire: string }>;
  broadcast(wire: string): Promise<void>;
  signatureState(
    signature: string,
    lastValidBlockHeight: bigint,
  ): Promise<{ state: LandedState; error: string | null }>;
  isTokenAccount(address: string): Promise<boolean>;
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
  // The request the passkey approves once to add this iPhone's Secure Enclave key to the wallet's own user.
  deviceKeyBody(wallet: Wallet, publicKey: string, name: string): Promise<string>;
  relayOwnerActivity(wallet: Wallet, stamped: StampedRequest): Promise<OwnerActivityResult>;
  agentSend(
    wallet: Wallet,
    agentKey: ApiKey,
    transfer: PreparedTransfer,
  ): Promise<{ sendTransactionStatusId: string }>;
  // Used only by the one-time vault migration: USDC from fliq's own fee-payer wallet.
  treasurySend(to: string, units: bigint, memo?: string): Promise<string>;
  // The vault autopay: the transfer signed and not sent, the treasury's USDC, and a past transfer found by its memo.
  signTreasurySend(
    to: string,
    units: bigint,
    memo: string,
  ): Promise<{ signature: string; wire: string; lastValidBlockHeight: bigint }>;
  treasuryBalance(): Promise<bigint>;
  findTreasuryMemo(memo: string): Promise<string | null>;
}

export type WalletConfig = {
  organizationId: string;
  apiPublicKey: string;
  apiPrivateKey: string;
  solanaRpcUrl: string;
  // A second RPC for sends only, used when the first one answers busy. Defaults to Solana's public endpoint.
  solanaFallbackRpcUrl?: string | null;
  feePayerKey: string | null;
};

const PUBLIC_SOLANA_RPC = "https://api.mainnet-beta.solana.com";

const GOOGLE_PROVIDER = "Google";
const GOOGLE_KEY_NAME = "fliq phone";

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
    solanaFallbackRpcUrl: env.SOLANA_FALLBACK_RPC_URL?.trim() || PUBLIC_SOLANA_RPC,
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
  // Only when the main RPC is the real network: tests that hand in their own rpc keep sends on it alone.
  const fallbackUrl = config.solanaFallbackRpcUrl;
  const fallbackRpc =
    !deps.rpc && fallbackUrl && fallbackUrl !== config.solanaRpcUrl
      ? createSolanaRpc(fallbackUrl, deps.fetch)
      : undefined;
  const now = deps.now ?? Date.now;
  let feePayer: Promise<FeePayer> | null = null;
  const payer = (): Promise<FeePayer> => {
    if (!config.feePayerKey) throw new Error("FLIQ_SOLANA_FEE_PAYER_KEY is not set");
    feePayer ??= feePayerFromKey(config.feePayerKey);
    return feePayer;
  };

  return {
    async createWallet(opening) {
      const { userId } = opening;
      if ("attestation" in opening)
        return turnkey.createSubOrganization({
          name: userId,
          userName: userId,
          passkey: opening.attestation,
        });
      return turnkey.createSubOrganization({
        name: userId,
        userName: userId,
        apiKey: { publicKey: opening.apiKey.publicKey, name: GOOGLE_KEY_NAME },
        oauth: { providerName: GOOGLE_PROVIDER, oidcToken: opening.oauth.oidcToken },
      });
    },
    addGoogleKey: (wallet, { oidcToken, publicKey }) =>
      turnkey.oauthLogin({ subOrganizationId: wallet.subOrganizationId, oidcToken, publicKey }),
    getBalance: (wallet) => usdcBalance(rpc, wallet.address),
    prepareUsdcTransfer: async ({ from, to, units, memo, openAccount, feeUnits }) => {
      if (feeUnits && !config.feePayerKey)
        throw new SolanaError("A send fee needs the treasury to send it to", "invalid_amount");
      return prepareUsdcTransfer(rpc, {
        from: from.address,
        to,
        units,
        memo,
        openAccount,
        ...(config.feePayerKey ? { feePayer: (await payer()).address } : {}),
        ...(feeUnits ? { fee: { to: (await payer()).address, units: feeUnits } } : {}),
      });
    },
    renew: (unsignedTransaction) => renewTransaction(rpc, unsignedTransaction),
    paysFees: () => config.feePayerKey !== null,
    coSign: async (wallet, stamped, unsignedTransaction) => {
      const signedTransaction = await turnkey.relaySolSign(stamped, wallet);
      return coSign(await payer(), { unsignedTransaction, signedTransaction });
    },
    broadcast: (wire) => broadcast(rpc, wire, fallbackRpc ? { fallback: fallbackRpc } : {}),
    signatureState: (signature, lastValidBlockHeight) => signatureState(rpc, signature, lastValidBlockHeight),
    isTokenAccount: (address) => isTokenAccount(rpc, address),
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
    deviceKeyBody: async (wallet, publicKey, name) =>
      deviceKeyBody({
        subOrganizationId: wallet.subOrganizationId,
        userId: await turnkey.rootUserId(wallet.subOrganizationId),
        publicKey,
        name,
        timestampMs: now(),
      }),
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
    signTreasurySend: async (to, units, memo) => signTreasuryUsdc(rpc, await payer(), { to, units, memo }),
    treasuryBalance: async () => usdcBalance(rpc, (await payer()).address),
    findTreasuryMemo: async (memo) => findMemoSignature(rpc, (await payer()).address, memo),
  };
}
