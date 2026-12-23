import { parseKey } from "../../../packages/db/src/crypto.js";
import { refundAddressesFrom } from "./refund-address.js";

export interface Config {
  port: number;
  accessSecret: string;
  dataKey: Buffer;
  hashKey: Buffer;
  rpId: string;
  rpName: string;
  origins: string[];
  nearRootAccount: string;
  vaultAccount: string;
  agentApiPayToAddress: string;
  // The USDC contract the vault accepts, so a top-up the user relays from their own account can be recognised.
  usdcContract: string;
  // Where a provider refunds a payout funded on each network, from PROVIDER_REFUND_ADDRESS_<NETWORK>. An Intents payout
  // funds the provider on another network, so the vault's NEAR account cannot receive that refund.
  providerRefundAddresses: Partial<Record<string, string>>;
  emailLinkBaseUrl: string;
  emailFrom: string;
  resendApiKey: string | undefined;
  // OAuth client ids whose Google ID tokens sign a user in: the web client the apps ask for a token with, and any
  // platform clients. Empty turns POST /auth/google off (503 route_unavailable).
  googleClientIds: string[];
  payLinkBase: string;
  // Decision 12: sandbox and production are separate deployments, so each issues and accepts one key environment.
  keyEnvironment: "test" | "live";
  // Refactor flags (docs/adr/0002). Both default off, so production behaves exactly as before until they are set.
  features: Features;
}

export interface Features {
  // FLIQ_SOLANA_WALLETS: new signups get a Turnkey passkey wallet holding USDC on Solana.
  solanaWallets: boolean;
  // FLIQ_NEAR_DEPOSITS_PAUSED: stop offering new NEAR, 1Click and cross-chain top-up addresses.
  nearDepositsPaused: boolean;
}

// Only an explicit "1", "true", "yes" or "on" turns a flag on; anything else, including a typo, leaves it off.
export function flag(value: string | undefined): boolean {
  return ["1", "true", "yes", "on"].includes((value ?? "").trim().toLowerCase());
}

export function featuresFrom(env: NodeJS.ProcessEnv): Features {
  return {
    solanaWallets: flag(env.FLIQ_SOLANA_WALLETS),
    nearDepositsPaused: flag(env.FLIQ_NEAR_DEPOSITS_PAUSED),
  };
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    port: Number(env.PORT ?? 4000),
    accessSecret: required(env, "FLIQ_ACCESS_SECRET"),
    dataKey: parseKey(required(env, "FLIQ_DATA_KEY")),
    hashKey: parseKey(required(env, "FLIQ_HASH_KEY")),
    rpId: env.WEBAUTHN_RP_ID ?? "localhost",
    rpName: "fliq",
    origins: (env.WEBAUTHN_ORIGINS ?? "http://localhost:3000")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
    nearRootAccount: env.NEAR_ROOT_ACCOUNT ?? "fliq.near",
    vaultAccount: env.VAULT_ACCOUNT ?? "fliq-vault.testnet",
    agentApiPayToAddress: env.AGENT_API_PAY_TO_ADDRESS ?? "live-naira-rate.testnet",
    usdcContract: env.USDC_CONTRACT_ID ?? "usdc.test.near",
    providerRefundAddresses: refundAddressesFrom(env),
    emailLinkBaseUrl: env.EMAIL_LINK_BASE_URL ?? "http://localhost:3000",
    emailFrom: env.EMAIL_FROM ?? "FLIQ <noreply@fliq.cash>",
    resendApiKey: env.RESEND_API_KEY || undefined,
    googleClientIds: (env.GOOGLE_CLIENT_IDS ?? "")
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean),
    payLinkBase: (env.PAY_LINK_BASE_URL ?? "https://pay.fliq.money").replace(/\/+$/, ""),
    keyEnvironment: env.FLIQ_ENV === "production" ? "live" : "test",
    features: featuresFrom(env),
  };
}
