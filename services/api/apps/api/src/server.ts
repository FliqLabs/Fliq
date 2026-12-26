// Must stay first: Sentry instruments fastify and http only if it is initialised before they load.
import "../../../packages/observability/instrument-api.js";
import { createOneClickClient } from "../../../packages/chains/oneclick/index.js";
import {
  createNearRpc,
  createRelayerClient,
  INTENTS_CONTRACT,
  intentsBalances,
  TokenStorage,
  type NearRpc,
} from "../../../packages/chains/near/index.js";
import { MockVault, NearVault, type VaultClient } from "../../../packages/chains/vault/index.js";
import { createSolanaRpc, latestSolanaArrival } from "../../../packages/chains/watchers/index.js";
import { DEFAULT_ROUTING_CONFIG, NO_SIGNALS } from "../../../packages/domain/routing.js";
import { withCache } from "../../../packages/providers/cache.js";
import { enabledAdapters } from "../../../packages/providers/enabled.js";
import { MockProvisioner, RelayerProvisioner } from "./accounts.js";
import { buildApp } from "./app.js";
import { createEmailSender } from "./auth/email-links.js";
import { flag, loadConfig } from "./config.js";
import { createPlans, planConfigFrom } from "./plans.js";
import { createReferrals, referralConfigFrom, type InviteClicks } from "./referrals.js";
import { createVaultAutopay } from "./vault-autopay.js";
import { createDatabase, unitOf } from "./db.js";
import { createDeposits, startDepositWatch } from "./deposits.js";
import { createRefunds } from "./refunds.js";
import { createHandlers } from "./handlers.js";
import { OneClickHops } from "./hop.js";
import { DEFAULT_DEADLINE_MARGIN_MS, DEFAULT_GUARD_BPS, DEFAULT_VELOCITY } from "./payouts.js";
import { createRateBoard, startRateSampler } from "./rate-board.js";
import { createLimiter } from "./rate-limit.js";
import { connectRedis, withReconnect } from "./redis.js";
import { sandboxAdapters } from "./sandbox.js";
import { startHealthChecks, type Probe } from "./status.js";
import { createWebhookHandler } from "./webhooks.js";
import { startWebhookDelivery } from "./webhook-delivery.js";
import { startVaultSync } from "./vault-sync.js";
import { startVaultReconcile } from "./vault-reconcile.js";
import { alertConfigFromEnv, createAlerts } from "./alerts.js";
import { createOps, opsConfigFromEnv } from "./ops.js";
import { createSends, startSendWatch } from "./sends.js";
import { createSolanaWallets } from "./solana-wallet.js";
import { createSolanaTopUps, type TopUpChange } from "./solana-topups.js";
import { createTopUpBridge } from "./topup-bridge.js";
import { createBaseHop, createIris } from "../../../packages/chains/base/index.js";
import { createAgentSigners } from "./solana-agents.js";
import { createEarn, earnAccessFrom } from "./earn.js";
import { createSolanaRpc as createWalletRpc } from "../../../packages/wallet/solana.js";
import { createPaycrestOnramp } from "../../../packages/providers/paycrest/onramp.js";
import { createWalletService, walletConfigFrom } from "../../../packages/wallet/index.js";
import { payoutRefresher, startPayoutWatch } from "./payout-watch.js";
import { apnsFromEnv, createApnsSender, startPushDispatch } from "./push.js";
import { startNotificationJobs } from "./notification-jobs.js";
import { broadcastFrom, startBroadcast } from "./broadcast.js";
import { fullName } from "./people.js";
import { startLiveActivityDispatch } from "./live-activities.js";
import { usageRecorder } from "./usage.js";
import { httpsTransport } from "../../../packages/webhooks/transport.js";

const config = loadConfig();
const unit = unitOf(createDatabase());
// Lines a person must act on (watchers, refunded deposits, server errors, a quote outage) go to the alert channel as
// well as the log. They are written with console until the app's logger exists.
let warn = (message: string) => console.warn(message);
const alert = createAlerts({ config: alertConfigFromEnv(process.env), log: (message) => warn(message) });

// Every provider whose keys are set, otherwise the sandbox provider so a fresh clone needs no keys.
const configured = enabledAdapters(process.env, {
  alert: (event) => alert(`[provider alert] ${event.provider} ${event.kind}`),
}).map((adapter) => withCache(adapter, { hashKey: config.hashKey }));
const adapters = configured.length > 0 ? configured : sandboxAdapters();

// The deployed vault when an RPC and the registration key are set; otherwise Ladipeo's in-memory model for local runs.
const usdcContract = config.usdcContract;
const registrationAccount = process.env.NEAR_REGISTRATION_ACCOUNT_ID ?? "registrar.test.near";
const registrationKey = process.env.NEAR_REGISTRATION_PRIVATE_KEY?.trim();
const nearRpcUrl = process.env.NEAR_RPC_URL?.trim();
// Top-ups and refunds are addressed to VAULT_ACCOUNT, so the contract the backend signs for must be that same account.
if (
  registrationKey &&
  process.env.VAULT_CONTRACT_ID &&
  process.env.VAULT_CONTRACT_ID !== config.vaultAccount
) {
  throw new Error("VAULT_CONTRACT_ID and VAULT_ACCOUNT name different vaults");
}
if (registrationKey && !nearRpcUrl)
  throw new Error("NEAR_REGISTRATION_PRIVATE_KEY is set but NEAR_RPC_URL is not");
const mockVault = registrationKey
  ? null
  : new MockVault({
      registrar: registrationAccount,
      usdc: usdcContract,
      now: () => BigInt(Date.now()) * 1_000_000n,
    });
// Public mainnet endpoints taken in turn when the main one rate limits. NEAR_RPC_FALLBACK_URLS overrides them.
const MAINNET_FALLBACKS = ["https://free.rpc.fastnear.com", "https://rpc.mainnet.near.org"];
const nearRpcFallbacks = process.env.NEAR_RPC_FALLBACK_URLS?.trim()
  ? process.env.NEAR_RPC_FALLBACK_URLS.split(",")
      .map((url) => url.trim())
      .filter(Boolean)
  : nearRpcUrl?.includes("mainnet")
    ? MAINNET_FALLBACKS
    : [];
const nearRpc = nearRpcUrl ? createNearRpc({ url: nearRpcUrl, fallbackUrls: nearRpcFallbacks }) : null;
const vault: VaultClient =
  mockVault ??
  new NearVault({
    rpc: nearRpc as NearRpc,
    contractId: config.vaultAccount,
    registration: { accountId: registrationAccount, privateKey: registrationKey as string },
  });

const storagePayerAccount = process.env.NEAR_STORAGE_PAYER_ACCOUNT_ID?.trim();
const storagePayerKey = process.env.NEAR_STORAGE_PAYER_PRIVATE_KEY?.trim();
if (!mockVault && !(storagePayerAccount && storagePayerKey)) {
  throw new Error(
    "The deployed vault needs NEAR_STORAGE_PAYER_ACCOUNT_ID and NEAR_STORAGE_PAYER_PRIVATE_KEY to register payout addresses",
  );
}
const tokenStorage = mockVault
  ? { ensure: async (accountId: string) => mockVault.registerStorage(accountId) }
  : new TokenStorage({
      rpc: nearRpc as NearRpc,
      tokenContractId: usdcContract,
      payer: { accountId: storagePayerAccount as string, privateKey: storagePayerKey as string },
    });

// Paycrest takes no NEAR, so a NEAR sender reaches it through 1Click. Without a 1Click URL there is no hop.
const oneClick = process.env.ONECLICK_URL
  ? createOneClickClient({
      baseUrl: process.env.ONECLICK_URL,
      apiKey: process.env.ONECLICK_API_KEY || undefined,
    })
  : undefined;
const hops = oneClick
  ? new OneClickHops({
      client: oneClick,
      slippageBps: Number(process.env.ONECLICK_SLIPPAGE_BPS ?? 50),
      // 1Click is mainnet only and answers a testnet refundTo with 400 "Internal server error". Dry quotes never take
      // funds, so any mainnet account prices correctly.
      pricingRefundTo: process.env.ONECLICK_PRICING_REFUND_TO ?? "intents.near",
      pricingRecipient:
        process.env.ONECLICK_PRICING_RECIPIENT ?? "0x0000000000000000000000000000000000000001",
    })
  : undefined;

const ok = { result: "ok" } as const;
const redis = process.env.REDIS_URL ? connectRedis(process.env.REDIS_URL) : undefined;
const probes: Probe[] = [
  // The time to get back onto the event loop is the latency, so a blocked process reads as degraded.
  {
    id: "api",
    name: "API",
    kind: "service",
    run: () => new Promise<typeof ok>((resolve) => setImmediate(() => resolve(ok))),
  },
  {
    id: "database",
    name: "Database",
    kind: "service",
    run: async () => (await unit((tx) => tx.$queryRaw`SELECT 1`), ok),
  },
  ...(redis
    ? [
        {
          id: "redis",
          name: "Redis",
          kind: "service" as const,
          run: async () =>
            (await withReconnect(redis, () => redis.ping())) === "PONG" ? ok : { result: "down" as const },
        },
      ]
    : []),
  ...(oneClick
    ? [
        {
          id: "near_intents",
          name: "NEAR Intents",
          kind: "service" as const,
          run: async () => ((await oneClick.tokens()).length > 0 ? ok : { result: "down" as const }),
        },
      ]
    : []),
  ...(mockVault
    ? []
    : [
        {
          id: "vault",
          name: "Vault",
          kind: "service" as const,
          run: async () => (await vault.getBalance(registrationAccount), ok),
        },
      ]),
  // Only configured providers: the sandbox provider always reports healthy, which says nothing.
  ...configured.map((adapter) => ({
    id: adapter.id,
    name: adapter.id.charAt(0).toUpperCase() + adapter.id.slice(1),
    kind: "provider" as const,
    run: async () => ((await adapter.health()).healthy ? ok : { result: "down" as const }),
  })),
];

const solanaRpc = createSolanaRpc({
  url: process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com",
  commitment: "confirmed",
  timeoutMs: 3_000,
});
const deposits = createDeposits({
  client: oneClick,
  paused: () => config.features.nearDepositsPaused,
  vaultAccount: config.vaultAccount,
  usdcContract,
  slippageBps: Number(process.env.ONECLICK_DEPOSIT_SLIPPAGE_BPS ?? 200),
  arrivals: { solana: ({ address, mint, since }) => latestSolanaArrival(solanaRpc, address, mint, since) },
  alert,
  // Railway names the public domain itself; PUBLIC_API_URL overrides it behind a custom domain.
  publicBaseUrl:
    process.env.PUBLIC_API_URL ||
    (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : undefined),
  // The MockVault stands in for the chain, so it is handed the ft_transfer_call 1Click makes to the real vault.
  ...(mockVault
    ? {
        onLanded: ({ account, units, message }: { account: string; units: bigint; message: string }) => {
          const returned = mockVault.ftOnTransfer({
            predecessor: usdcContract,
            senderId: "intents.near",
            amount: units,
            msg: message,
          });
          if (returned > 0n) console.error("[deposits] vault refused a top-up", account);
        },
      }
    : {}),
});

const intentsContract = process.env.INTENTS_CONTRACT_ID?.trim() || INTENTS_CONTRACT;
const refunds = createRefunds({
  client: oneClick,
  vaultAccount: config.vaultAccount,
  usdcContract,
  slippageBps: Number(process.env.ONECLICK_DEPOSIT_SLIPPAGE_BPS ?? 200),
  intentsContract,
  ...(nearRpc ? { balances: (account: string) => intentsBalances(nearRpc, account, intentsContract) } : {}),
});

const sends = createSends({
  client: oneClick,
  usdcContract,
  slippageBps: Number(process.env.ONECLICK_SEND_SLIPPAGE_BPS ?? 100),
  tokenStorage,
  log: (message) => console.warn(message),
});

const quoteDeps = {
  adapters,
  ...(hops ? { hop: hops } : {}),
  vault,
  routing: DEFAULT_ROUTING_CONFIG,
  signals: NO_SIGNALS,
  now: () => new Date(),
};
const rateBoard = createRateBoard(quoteDeps, unit);

// With a relayer, claiming a name creates the user's NEAR account on chain; without one, nothing is created on chain.
const relayerUrl = process.env.RELAYER_URL?.trim();
const relayerToken = process.env.RELAYER_AUTH_TOKEN?.trim();
if (relayerUrl && !relayerToken)
  console.warn("RELAYER_URL is set without RELAYER_AUTH_TOKEN: names are claimed without NEAR accounts.");
const relayer =
  relayerUrl && relayerToken ? createRelayerClient({ url: relayerUrl, authToken: relayerToken }) : undefined;
// On Render's free plan a service sleeps after 15 minutes without requests and takes about a minute to wake, longer
// than a name claim waits. Pinging it while the API is up keeps it awake.
const RELAYER_KEEPALIVE_MS = 10 * 60 * 1000;
if (relayer) {
  const ping = () =>
    relayer.health().catch((error: Error) => console.warn(`relayer health check failed: ${error.message}`));
  void ping();
  setInterval(ping, RELAYER_KEEPALIVE_MS).unref();
}
const provisioner = relayer
  ? new RelayerProvisioner(relayer, config.vaultAccount)
  : new MockProvisioner(
      config.vaultAccount,
      mockVault ? (account) => mockVault.registerStorage(account) : undefined,
    );

const ops = createOps({
  ...opsConfigFromEnv(process.env),
  ...(vault instanceof NearVault ? { liabilities: () => vault.getLiabilities() } : {}),
  log: alert,
});
const payoutWatch = { unit, adapters, ...(oneClick ? { oneClick } : {}), now: () => new Date(), log: alert };
const walletConfig = walletConfigFrom(process.env, config.features.solanaWallets);
const cashOutAdapter = adapters.find((adapter) => adapter.id === "paycrest");
const walletService = walletConfig ? createWalletService(walletConfig) : null;
const paycrestKey = process.env.PAYCREST_API_KEY?.trim();
// FLIQ_PLUS: covered sends, the fee past them and fliq Plus. Points are always on.
const plans = createPlans({ unit, plans: planConfigFrom(process.env) });
const solana = walletService
  ? createSolanaWallets({
      config,
      wallets: walletService,
      unit,
      plans,
      ...(cashOutAdapter ? { cashOut: cashOutAdapter } : {}),
      crossings: sends,
    })
  : undefined;
const hopKey = process.env.FLIQ_BASE_HOP_KEY?.trim();
const baseRpcUrl = process.env.BASE_RPC_URL?.trim();
if (hopKey && !baseRpcUrl) throw new Error("FLIQ_BASE_HOP_KEY is set but BASE_RPC_URL is not");
const topUpBridge =
  hopKey && baseRpcUrl
    ? createTopUpBridge({
        hop: createBaseHop({ privateKey: hopKey, rpcUrl: baseRpcUrl }),
        iris: createIris(),
        log: alert,
      })
    : undefined;
const solanaTopUps = walletService
  ? createSolanaTopUps({
      config,
      ...(paycrestKey ? { onramp: createPaycrestOnramp({ apiKey: paycrestKey }) } : {}),
      ...(topUpBridge ? { bridge: topUpBridge } : {}),
    })
  : undefined;
const agentSigners = walletService ? createAgentSigners({ config, wallets: walletService }) : undefined;
const earn =
  walletService && walletConfig
    ? createEarn({
        config,
        wallets: walletService,
        rpc: createWalletRpc(walletConfig.solanaRpcUrl),
        access: earnAccessFrom(process.env),
        ...(process.env.JUPITER_API_KEY?.trim() ? { jupiterApiKey: process.env.JUPITER_API_KEY.trim() } : {}),
      })
    : undefined;
// Set once the follow pass exists: a Paycrest webhook calls it so the next ask happens now.
let followNow: () => void = () => undefined;
if (solana && solanaTopUps) {
  // Each step runs on its own, so one failing (a busy Solana RPC) never holds up the others, and failures are logged.
  const step = async (name: string, work: () => Promise<unknown>) =>
    work().catch((error: Error) => console.error(`[solana] sweep step ${name} failed: ${error.message}`));
  const sweep = async () => {
    await step("wallets", async () => {
      const wallets = await solana.sweep(unit);
      if (wallets.orphans > 0)
        alert(
          `[solana] ${wallets.orphans} Turnkey wallets created but not attached to a user for over 10 minutes`,
        );
    });
    // The slow pass also asks about top-ups Paycrest is holding for review, which can take days.
    if (cashOutAdapter) await step("poll", () => follow("all"));
    await step("slow", checkSlow);
    await step("sends", () => solana.settleSends(unit));
    await step("delivered", () => solanaTopUps.matchDeliveredAmounts(unit));
    await step("expire", () => solanaTopUps.expireUnpaid(unit));
    await step("bridge", async () => topUpBridge?.advance(unit));
    await step("fee payer", checkFeePayer);
  };
  // Paycrest's part of a bank top-up or a cash-out takes about a minute. Asking once a minute added up to another
  // minute before the app heard, and made the same transfer take two minutes one time and five the next. Money that
  // is moving is asked about every few seconds; one pass at a time, so a slow Paycrest never stacks passes up.
  let following: Promise<void> | null = null;
  const follow = (scope: "all" | "moving"): Promise<void> => {
    if (!cashOutAdapter) return Promise.resolve();
    // The slow pass is never dropped for a quick one already running: it goes right after it.
    if (following) return scope === "all" ? following.then(() => follow("all")) : following;
    const readOrder = (providerOrderId: string) => cashOutAdapter.getOrder({ providerOrderId });
    following = (async () => {
      await solanaTopUps.pollOpen(unit, readOrder, scope, topUpChanged);
      await solana.pollCashOuts(unit, readOrder, scope === "moving" ? 15 * 60_000 : undefined);
      // A top-up Paycrest paid to the hop is burned, and its burn followed, in the same pass.
      await topUpBridge?.advance(unit);
    })().finally(() => {
      following = null;
    });
    return following;
  };
  followNow = () => void follow("moving").catch(() => undefined);
  const usd = (units: bigint) => "$" + (Number(units) / 1e6).toFixed(2);
  const topUpChanged = (change: TopUpChange) => {
    console.log(
      "[topup] " + change.topUpId + " " + change.state + (change.reason ? " (" + change.reason + ")" : ""),
    );
    if (change.state === "reviewing")
      alert(
        "[topup] " +
          change.topUpId +
          ": Paycrest is holding a " +
          usd(change.usdUnits) +
          " bank deposit for review. It lands or goes back to the payer's bank; a review can take days." +
          " Chase support@paycrest.io with the order.",
      );
    if (change.state === "refunded")
      alert(
        "[topup] " +
          change.topUpId +
          ": Paycrest sent a " +
          usd(change.usdUnits) +
          " bank deposit back (" +
          (change.reason ?? "no reason given") +
          ").",
      );
  };
  // Money still not there after SLOW_AFTER_MS is told to a person once, so fliq hears before the user asks.
  const SLOW_AFTER_MS = 5 * 60_000;
  const toldSlow = new Set<string>();
  const checkSlow = async () => {
    for (const row of await solanaTopUps.slow(unit, SLOW_AFTER_MS)) {
      if (toldSlow.has(row.topUpId)) continue;
      toldSlow.add(row.topUpId);
      alert(
        "[topup] " +
          row.topUpId +
          ": Paycrest has had the naira for over 5 minutes and has not delivered " +
          usd(row.usdUnits) +
          ".",
      );
    }
    for (const row of await solana.slowCashOuts(unit, SLOW_AFTER_MS)) {
      if (toldSlow.has(row.id)) continue;
      toldSlow.add(row.id);
      alert(
        "[cash-out] " +
          row.id +
          ": sent to Paycrest over 5 minutes ago and not paid out yet (" +
          row.state +
          ").",
      );
    }
  };
  // fliq's fee payer pays every network fee and every new USDC account. Empty, no send can land, so it is watched.
  // One alert every six hours at most while it stays low.
  const FEE_PAYER_LOW_LAMPORTS = 50_000_000; // 0.05 SOL
  let feePayerAlertedAt = 0;
  const checkFeePayer = async () => {
    const address = await walletService?.feePayerAddress();
    if (!address || !walletConfig) return;
    const reply = await fetch(walletConfig.solanaRpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getBalance", params: [address] }),
    });
    const lamports = ((await reply.json()) as { result?: { value?: unknown } }).result?.value;
    if (typeof lamports !== "number" || lamports >= FEE_PAYER_LOW_LAMPORTS) return;
    if (Date.now() - feePayerAlertedAt < 6 * 60 * 60_000) return;
    feePayerAlertedAt = Date.now();
    alert(`[solana] fee payer ${address} is low: ${(lamports / 1e9).toFixed(4)} SOL. Top it up.`);
  };
  setInterval(() => void sweep(), Number(process.env.SOLANA_SWEEP_INTERVAL_MS ?? 60_000)).unref();
  setInterval(
    () =>
      void follow("moving").catch((error: Error) =>
        console.error("[solana] follow failed: " + error.message),
      ),
    Number(process.env.SOLANA_FOLLOW_INTERVAL_MS ?? 5_000),
  ).unref();
}
// FLIQ_VAULT_AUTOPAY: pays each old vault holder's balance to their new wallet from the treasury. Off by default.
const vaultAutopay =
  walletService && walletConfig?.feePayerKey
    ? createVaultAutopay({
        unit,
        wallets: walletService,
        view: (account) => vault.getBalance(account),
        enabled: () => flag(process.env.FLIQ_VAULT_AUTOPAY),
        alert,
      })
    : undefined;
if (vaultAutopay && flag(process.env.FLIQ_VAULT_AUTOPAY)) {
  let running = false;
  const payHolders = async () => {
    if (running) return;
    running = true;
    try {
      const counts = await vaultAutopay.sweep();
      if (Object.keys(counts).length > 0) console.warn(`[vault autopay] sweep ${JSON.stringify(counts)}`);
    } catch (error) {
      console.error(`[vault autopay] sweep failed: ${(error as Error).message}`);
    } finally {
      running = false;
    }
  };
  setInterval(
    () => void payHolders(),
    Number(process.env.FLIQ_VAULT_AUTOPAY_INTERVAL_MS ?? 10 * 60_000),
  ).unref();
}
// FLIQ_REFERRALS: invite friends. Both sides get points once the friend moves their first dollars.
// Invite taps live in Redis so every API replica sees them and a deploy keeps them; without Redis, in this process.
const inviteClicks: InviteClicks | undefined = redis
  ? {
      put: async (key, code, ttlSeconds) => {
        await withReconnect(redis, () => redis.set(key, code, "EX", ttlSeconds));
      },
      take: (key) => withReconnect(redis, () => redis.getdel(key)),
    }
  : undefined;
const referrals = createReferrals({
  unit,
  config,
  referrals: referralConfigFrom(process.env),
  plans,
  ...(inviteClicks ? { clicks: inviteClicks } : {}),
});
if (flag(process.env.FLIQ_REFERRALS)) {
  let running = false;
  const sweep = async () => {
    if (running) return;
    running = true;
    try {
      const found = await referrals.qualify();
      if (found.qualified || found.expired) console.warn(`[referrals] sweep ${JSON.stringify(found)}`);
    } catch (error) {
      console.error(`[referrals] sweep failed: ${(error as Error).message}`);
    } finally {
      running = false;
    }
  };
  setInterval(() => void sweep(), Number(process.env.FLIQ_REFERRAL_INTERVAL_MS ?? 60_000)).unref();
}
const handlers = createHandlers({
  referrals,
  plans,
  ...(solana ? { solana } : {}),
  ...(vaultAutopay ? { vaultAutopay } : {}),
  ...(solanaTopUps ? { solanaTopUps } : {}),
  ...(agentSigners ? { agentSigners } : {}),
  ...(earn ? { earn } : {}),
  refreshPayout: payoutRefresher(payoutWatch),
  config,
  unit,
  email: createEmailSender(config),
  provisioner,
  ...(relayer ? { relayer } : {}),
  vault,
  ...(nearRpc ? { nearRpc } : {}),
  ops,
  status: { probes },
  deposits,
  refunds,
  sends,
  rateBoard,
  quotes: quoteDeps,
  payouts: {
    config,
    adapters,
    velocity: DEFAULT_VELOCITY,
    now: () => new Date(),
    ...(hops
      ? {
          intents: {
            hops,
            vault,
            tokenStorage,
            guardBps: DEFAULT_GUARD_BPS,
            deadlineMarginMs: Number(process.env.ONECLICK_DEADLINE_MARGIN_MS ?? DEFAULT_DEADLINE_MARGIN_MS),
          },
        }
      : {}),
  },
});

const receiveWebhook = createWebhookHandler({ unit, adapters, dataKey: config.dataKey });
const app = buildApp({
  config,
  unit,
  handlers,
  logger: true,
  limiter: createLimiter(process.env.REDIS_URL),
  // A Paycrest webhook is applied as it comes, and brings the next ask forward so nothing waits for the pass.
  webhooks: async (provider, webhook) => {
    const reply = await receiveWebhook(provider, webhook);
    if (provider === "paycrest") followNow();
    return reply;
  },
  bankWebhook: (depositId, token, rawBody) => deposits.bankWebhook(unit, depositId, token, rawBody),
  recordUsage: usageRecorder(unit, (message) => console.error(message)),
  alert,
});
warn = (message) => app.log.warn(message);
let stopNotificationJobs = async () => {};
app.addHook("onClose", async () => stopNotificationJobs());
let stopBroadcast = async () => {};
app.addHook("onClose", async () => stopBroadcast());
await app.listen({ port: config.port, host: "0.0.0.0" });
startHealthChecks(unit, probes, Number(process.env.HEALTH_CHECK_INTERVAL_MS ?? 60_000));
startRateSampler(rateBoard, Number(process.env.RATE_SAMPLE_INTERVAL_MS ?? 60_000));
startDepositWatch(unit, deposits, Number(process.env.DEPOSIT_WATCH_INTERVAL_MS ?? 10_000), alert);
startSendWatch(unit, sends, Number(process.env.SEND_WATCH_INTERVAL_MS ?? 10_000), alert);
startPayoutWatch(payoutWatch, Number(process.env.PAYOUT_WATCH_INTERVAL_MS ?? 20_000));
startVaultSync(
  { unit, vault, now: () => new Date(), log: alert },
  Number(process.env.VAULT_SYNC_INTERVAL_MS ?? 15_000),
);
// Off unless VAULT_RECONCILE is set: "dry_run" only logs the drift, "apply" also writes the corrections.
const reconcileMode = process.env.VAULT_RECONCILE;
if (reconcileMode === "dry_run" || reconcileMode === "apply") {
  startVaultReconcile(
    {
      unit,
      chainBalance: (holder) => vault.getBalance(holder),
      now: () => new Date(),
      log: alert,
      apply: reconcileMode === "apply",
    },
    Number(process.env.VAULT_RECONCILE_INTERVAL_MS ?? 300_000),
  );
}
const apns = apnsFromEnv(process.env);
const apnsSender = apns ? createApnsSender(apns) : null;
stopNotificationJobs = startNotificationJobs({
  unit,
  vault,
  send: apnsSender,
  now: () => new Date(),
  log: (message) => app.log.warn(message),
});
stopBroadcast = startBroadcast({
  unit,
  send: apnsSender,
  broadcast: broadcastFrom(process.env, (message) => app.log.warn(message)),
  account: (name) => fullName(name, config),
  now: () => new Date(),
  log: (message) => app.log.warn(message),
});
startPushDispatch(
  {
    unit,
    send: apnsSender,
    dataKey: config.dataKey,
    now: () => new Date(),
    log: (message) => app.log.warn(message),
  },
  Number(process.env.PUSH_INTERVAL_MS ?? 3_000),
);
startLiveActivityDispatch(
  { unit, send: apnsSender, now: () => new Date(), log: (message) => app.log.warn(message) },
  Number(process.env.PUSH_INTERVAL_MS ?? 3_000),
);
startWebhookDelivery(
  { unit, config, transport: httpsTransport(), now: () => new Date() },
  Number(process.env.WEBHOOK_POLL_INTERVAL_MS ?? 2_000),
  (message) => app.log.error(message),
);
