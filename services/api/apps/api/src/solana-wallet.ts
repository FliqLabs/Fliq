import type { SolanaCashOut, SolanaDeviceKey, SolanaSend, SolanaWallet } from "@prisma/client";
import { decrypt } from "../../../packages/db/src/crypto.js";
import { newId } from "../../../packages/db/src/ids.js";
import type {
  Corridor,
  Country,
  FiatCurrency,
  OrderSnapshot,
  OrderStatus,
  ProviderAdapter,
} from "../../../packages/providers/types.js";
import { ProviderError } from "../../../packages/providers/errors.js";
import { findInstitution } from "../../../packages/providers/institutions/translate.js";
import { institutionCountry } from "./institutions.js";
import {
  SolanaError,
  TurnkeyError,
  USDC_DECIMALS,
  isSolanaAddress,
  stampPublicKey,
  type PasskeyAttestation,
  type Wallet,
  type WalletOpening,
  type WalletService,
} from "../../../packages/wallet/index.js";
import { SIGN_TX_TYPE, SOL_SEND_TYPE } from "../../../packages/wallet/turnkey.js";
import type { Config } from "./config.js";
import type { Db, Unit } from "./db.js";
import { formatUnits, parseUnits } from "./deposits.js";
import { ApiError, conflict, invalidRequest, notFound } from "./errors.js";
import { holdSpend, releaseSpend } from "./limits.js";
import { fullName } from "./people.js";
import { PLAN_SEND_KIND, type Plans, planMemo } from "./plans.js";
import type { Sends } from "./sends.js";

export interface SolanaWalletDeps {
  config: Config;
  wallets: WalletService;
  // Writes each new Turnkey wallet in its own transaction, so a signup that rolls back leaves a visible claim.
  unit: Unit;
  // The off-ramp for cash-outs. Absent means cash-outs answer route_unavailable.
  cashOut?: ProviderAdapter;
  // NEAR Intents swaps, for a send to a wallet on another network: the USDC goes to the swap's Solana deposit address.
  crossings?: Pick<Sends, "quote" | "save">;
  // Covered sends, the fee past them, and fliq Plus. Absent means every send is free and Plus cannot be bought.
  plans?: Pick<Plans, "sendFee" | "record" | "config">;
  now?: () => Date;
}

// A claim with no wallet attached this long after Turnkey made it belongs to a signup that did not finish.
export const ORPHAN_AFTER_MS = 10 * 60_000;
// How long fliq waits for an account-opening transaction to land before sending another.
const OPEN_RETRY_MS = 2 * 60_000;
const HOME_CURRENCIES = ["NGN", "KES"] as const;
export type HomeRate = (currency: (typeof HOME_CURRENCIES)[number]) => Promise<string>;

export type SolanaWallets = ReturnType<typeof createSolanaWallets>;

// A Google account's phone: its own P-256 key, and the Google id token whose nonce names that key.
export type GoogleKey = { publicKey: string; idToken: string };
// The name the security screen gives a key that arrived with Google sign-in.
const GOOGLE_KEY_NAME = "Phone";

// Who is paid: a fliq person, a saved bank account to cash out to, or any Solana wallet address.
export type DraftInput = {
  to: { person: string } | { recipient_id: string } | { address: string; chain?: string };
  usd: string;
};
// fliq's fee payer opens a new wallet's USDC account (about $0.30 of SOL rent), so a send that needs one has a floor.
const MIN_NEW_ACCOUNT_UNITS = 1_000_000n;
type Draft = {
  send: SolanaSend;
  crossingId?: string;
  toName: string;
  feeUnits: bigint;
  receive: { amount: string; currency: string };
};

// fliq's bank table knows each bank's country. A code it lacks is a Paycrest one, which names its country in letters
// five and six (MOMOUGPC is Uganda). Older Nigerian accounts carry bare NIBSS codes like "058".
export function countryOfInstitution(code: string): Country {
  const country = institutionCountry(code, findInstitution(code)?.country);
  return country in CASH_OUT_CURRENCY ? country : "NG";
}

const CASH_OUT_CURRENCY: Partial<Record<Country, FiatCurrency>> = {
  NG: "NGN",
  KE: "KES",
  GH: "GHS",
  UG: "UGX",
  TZ: "TZS",
  RW: "RWF",
  ZM: "ZMW",
};
const SOURCE = { asset: "USDC", chain: "solana" } as const;
// Paycrest's amountToTransfer is the amount plus its fees. More than this over what the user asked for is refused,
// so a wrong quote can never ask the user to sign for much more than they meant.
const MAX_FEE_BPS = 1_000n;
const ACCOUNT_CHECKS = 30;
const ACCOUNT_CHECK_MS = 500;
const CASH_OUT_POLL_MS = 48 * 60 * 60_000;
const FINAL_CASH_OUTS = ["settled", "refunded", "failed", "expired"];
// Long enough for Face ID and for the dollars to land before the provider closes its address.
const ORDER_MARGIN_MS = 60_000;
// An approval takes seconds; one still open after this was cut off.
const SETTLE_AFTER_MS = 2 * 60_000;
const expired = () => new ApiError(410, "send_expired", "This quote ran out. Get a new one.");
const holdRef = (sendId: string) => `solana:${sendId}`;
const dollars = (units: bigint) => formatUnits(units, USDC_DECIMALS);
const wholeDollars = (units: bigint) => (units / 10n ** BigInt(USDC_DECIMALS)).toLocaleString("en-US");
const PAYOUT_CAP_PROBES = 16;

export function createSolanaWallets({
  config,
  wallets,
  unit: record,
  cashOut,
  crossings,
  plans,
  now = () => new Date(),
}: SolanaWalletDeps) {
  async function claimNew(opening: WalletOpening) {
    const { userId } = opening;
    const created = await call(() => wallets.createWallet(opening));
    return record((tx) =>
      tx.solanaWalletClaim.create({
        data: {
          id: newId("swc"),
          userId,
          subOrganizationId: created.subOrganizationId,
          walletId: created.walletId,
          address: created.address,
        },
      }),
    );
  }

  async function attach(tx: Db, opening: WalletOpening): Promise<SolanaWallet> {
    const { userId } = opening;
    const existing = await tx.solanaWallet.findUnique({ where: { userId } });
    if (existing) return existing;
    // A claim from an unfinished passkey signup holds a wallet that passkey owns, so a Google opening never reuses one.
    const orphan =
      "attestation" in opening
        ? await tx.solanaWalletClaim.findFirst({
            where: { userId, attachedAt: null },
            orderBy: { createdAt: "desc" },
          })
        : null;
    const claim = orphan ?? (await claimNew(opening));
    await tx.solanaWalletClaim.update({ where: { id: claim.id }, data: { attachedAt: now() } });
    return tx.solanaWallet.create({
      data: {
        id: newId("sow"),
        userId,
        subOrganizationId: claim.subOrganizationId,
        walletId: claim.walletId,
        address: claim.address,
      },
    });
  }

  async function activateKey(tx: Db, userId: string, publicKey: string): Promise<void> {
    await tx.solanaDeviceKey.upsert({
      where: { userId_publicKey: { userId, publicKey } },
      create: { id: newId("sdk"), userId, publicKey, name: GOOGLE_KEY_NAME, state: "active" },
      update: { state: "active", pendingBody: null },
    });
  }

  async function openOne(unit: Unit, wallet: SolanaWallet): Promise<"ready" | "sent" | "skipped"> {
    if (await wallets.usdcAccountReady(toWallet(wallet))) {
      await unit((tx) =>
        tx.solanaWallet.update({ where: { id: wallet.id }, data: { usdcAccountReady: true } }),
      );
      return "ready";
    }
    if (!(await wallets.feePayerAddress())) return "skipped";
    const tried = wallet.usdcAccountTried?.getTime() ?? 0;
    if (now().getTime() - tried < OPEN_RETRY_MS) return "skipped";
    // The try is stored first, so a send that fails is not retried before OPEN_RETRY_MS.
    await unit((tx) =>
      tx.solanaWallet.update({ where: { id: wallet.id }, data: { usdcAccountTried: now() } }),
    );
    const signature = await wallets.openUsdcAccount(toWallet(wallet));
    await unit((tx) =>
      tx.solanaWallet.update({ where: { id: wallet.id }, data: { usdcAccountTx: signature } }),
    );
    return "sent";
  }

  async function home(currency: string, homeRate: HomeRate | undefined) {
    const code = HOME_CURRENCIES.find((item) => item === currency.toUpperCase());
    if (!code || !homeRate) return null;
    const rate = await homeRate(code).catch(() => null);
    return rate ? { currency: code, rate } : null;
  }

  async function walletOf(tx: Db, userId: string): Promise<SolanaWallet> {
    const row = await tx.solanaWallet.findUnique({ where: { userId } });
    if (!row) throw notFound("This account has no wallet yet.");
    return row;
  }

  async function spendable(wallet: Wallet, units: bigint): Promise<void> {
    const balance = await call(() => wallets.getBalance(wallet));
    if (balance < units) throw new ApiError(422, "insufficient_balance", `You have $${dollars(balance)}.`);
  }

  async function prepare(
    wallet: SolanaWallet,
    to: string,
    units: bigint,
    memo: string | undefined,
    openAccount = false,
    feeUnits = 0n,
  ) {
    const prepared = await call(() =>
      wallets.prepareUsdcTransfer({ from: toWallet(wallet), to, units, memo, openAccount, feeUnits }),
    );
    // With fliq's fee payer the passkey only signs; fliq co-signs and sends, so no Turnkey gas sponsorship is used.
    const body = wallets.paysFees()
      ? JSON.stringify({
          type: SIGN_TX_TYPE,
          timestampMs: String(now().getTime()),
          organizationId: wallet.subOrganizationId,
          parameters: {
            signWith: wallet.address,
            unsignedTransaction: prepared.unsignedTransaction,
            type: "TRANSACTION_TYPE_SOLANA",
          },
        })
      : JSON.stringify({
          type: SOL_SEND_TYPE,
          timestampMs: String(now().getTime()),
          organizationId: wallet.subOrganizationId,
          parameters: {
            unsignedTransaction: prepared.unsignedTransaction,
            signWiths: prepared.signWiths,
            sponsor: true,
            caip2: prepared.caip2,
            recentBlockhash: prepared.recentBlockhash,
          },
        });
    return { body, lastValidBlockHeight: prepared.lastValidBlockHeight };
  }

  async function draftView(unit: Unit, userId: string, draft: Draft, units: bigint) {
    const credentials = await unit((tx) =>
      tx.passkeyCredential.findMany({ where: { userId }, select: { credentialId: true } }),
    );
    return {
      send_id: draft.send.id,
      to_name: draft.toName,
      usd: dollars(units),
      fee_usd: dollars(draft.feeUnits),
      receive: draft.receive,
      cash_out_id: draft.send.cashOutId ?? null,
      crossing_id: draft.crossingId ?? null,
      approval: {
        body: draft.send.activityBody,
        rp_id: config.rpId,
        credential_ids: credentials.map((credential) => credential.credentialId),
      },
    };
  }

  async function refresh(unit: Unit, send: SolanaSend): Promise<SolanaSend> {
    if (send.state !== "submitted") return send;
    let landed: { state: string; signature: string | null; error: string | null };
    if (send.turnkeyStatusId) {
      const wallet = await unit((tx) => walletOf(tx, send.userId));
      const status = await call(() => wallets.sendStatus(toWallet(wallet), send.turnkeyStatusId as string));
      landed = {
        state:
          status.status === "INCLUDED" ? "confirmed" : status.status === "FAILED" ? "failed" : "submitted",
        signature: status.signature,
        error: status.error,
      };
    } else if (send.signature) {
      const status = await call(() =>
        wallets.signatureState(send.signature as string, send.lastValidBlockHeight),
      );
      landed = {
        state: status.state === "pending" ? "submitted" : status.state,
        signature: send.signature,
        error: status.error,
      };
    } else return send;
    if (landed.state === "submitted") return send;
    return unit(async (tx) => {
      if (landed.state === "failed") {
        await releaseSpend(tx, holdRef(send.id));
        if (send.cashOutId) await moveCashOut(tx, send.cashOutId, "failed");
      }
      return tx.solanaSend.update({
        where: { id: send.id },
        data: { state: landed.state, signature: landed.signature, error: landed.error },
      });
    });
  }

  // fliq's charge for a send to a person or a wallet: nothing while the user has covered sends left (plans.ts).
  async function sendFee(unit: Unit, userId: string): Promise<bigint> {
    if (!plans || !wallets.paysFees()) return 0n;
    return unit((tx) => plans.sendFee(tx, userId, now()));
  }

  // fliq Plus: one payment to the treasury, signed like any send. The plan row is written with the draft and only
  // counts once the send is confirmed, so a draft that is never approved buys nothing.
  async function draftPlus(unit: Unit, userId: string): Promise<Draft & { planId: string }> {
    if (!plans?.config.enabled) throw new ApiError(503, "route_unavailable", "fliq Plus is not open yet.");
    const treasury = await wallets.feePayerAddress();
    if (!treasury) throw new ApiError(503, "route_unavailable", "fliq Plus is not available right now.");
    const wallet = await unit((tx) => walletOf(tx, userId));
    const units = plans.config.priceUnits;
    await spendable(toWallet(wallet), units);
    const planId = newId("pln");
    const { body, lastValidBlockHeight } = await prepare(wallet, treasury, units, planMemo(planId));
    const { send, plan } = await unit(async (tx) => {
      const send = await tx.solanaSend.create({
        data: {
          id: newId("sos"),
          userId,
          kind: PLAN_SEND_KIND,
          toAddress: treasury,
          units,
          memo: planMemo(planId),
          activityBody: body,
          lastValidBlockHeight,
        },
      });
      const plan = await plans.record(tx, userId, send.id, now());
      return { send, plan };
    });
    return {
      send,
      planId: plan.id,
      toName: "fliq Plus",
      feeUnits: 0n,
      receive: { amount: dollars(units), currency: "USD" },
    };
  }

  // Any Solana wallet. fliq's fee payer pays the fee and, for a wallet that never held USDC, opens its account.
  async function sendToAddress(unit: Unit, userId: string, to: string, units: bigint): Promise<Draft> {
    const address = to.trim();
    const wallet = await unit((tx) => walletOf(tx, userId));
    if (address === wallet.address) throw invalidRequest("That is your own wallet.");
    if (!isSolanaAddress(address)) throw invalidRequest("That is not a Solana wallet address.");
    if (await call(() => wallets.isTokenAccount(address)))
      throw invalidRequest("That is a token account, not a wallet. Paste the wallet address instead.");
    await spendable(toWallet(wallet), units);
    const ready = await call(() => wallets.usdcAccountReady({ address } as Wallet));
    if (!ready && !wallets.paysFees()) throw invalidRequest("That wallet cannot receive dollars yet.");
    if (!ready && units < MIN_NEW_ACCOUNT_UNITS)
      throw invalidRequest("This wallet has never held dollars, so the first send must be at least $1.");
    const feeUnits = await sendFee(unit, userId);
    await spendable(toWallet(wallet), units + feeUnits);
    const { body, lastValidBlockHeight } = await prepare(wallet, address, units, undefined, !ready, feeUnits);
    const send = await unit((tx) =>
      tx.solanaSend.create({
        data: {
          id: newId("sos"),
          userId,
          kind: "send",
          toAddress: address,
          units,
          feeUnits,
          activityBody: body,
          lastValidBlockHeight,
        },
      }),
    );
    return {
      send,
      toName: `${address.slice(0, 4)}…${address.slice(-4)}`,
      feeUnits,
      receive: { amount: dollars(units), currency: "USD" },
    };
  }

  // A wallet on another network: NEAR Intents gives a Solana deposit address for the swap, and the wallet sends the
  // USDC there like any other send. The crossing is followed under its own id, through GET /sends/{id}.
  async function sendAcross(
    unit: Unit,
    userId: string,
    chain: string,
    to: string,
    units: bigint,
  ): Promise<Draft> {
    if (!crossings)
      throw new ApiError(503, "route_unavailable", "Sends to other networks are not available yet.");
    const wallet = await unit((tx) => walletOf(tx, userId));
    await spendable(toWallet(wallet), units);
    const quoted = await crossings.quote(
      unit,
      userId,
      { chain, address: to, amount: dollars(units) },
      { solanaAddress: wallet.address },
    );
    const draft = await sendToAddress(unit, userId, quoted.swap.depositAddress as string, units);
    const crossing = await unit((tx) => crossings.save(tx, userId, quoted));
    const address = quoted.address;
    return {
      ...draft,
      crossingId: crossing.send_id,
      toName: `${address.slice(0, 6)}…${address.slice(-4)}`,
      feeUnits: units > quoted.receives ? units - quoted.receives : 0n,
      receive: { amount: dollars(quoted.receives), currency: quoted.network.token.toUpperCase() },
    };
  }

  async function sendToPerson(unit: Unit, userId: string, name: string, units: bigint): Promise<Draft> {
    const { wallet, person } = await unit(async (tx) => {
      const person = await tx.user.findUnique({ where: { nearAccount: fullName(name, config) } });
      return {
        wallet: await walletOf(tx, userId),
        person: person
          ? { user: person, wallet: await tx.solanaWallet.findUnique({ where: { userId: person.id } }) }
          : null,
      };
    });
    if (!person) throw notFound("No one on fliq has that name.");
    if (person.user.id === userId) throw invalidRequest("That is you.");
    if (!person.wallet) throw invalidRequest("They cannot receive dollars yet.");
    await spendable(toWallet(wallet), units);
    // fliq opens accounts only when money is about to arrive, so a person who never received has none yet. The fee
    // payer opens it inside this send, which the sender signs, and only for at least $1.
    const ready =
      person.wallet.usdcAccountReady ||
      (await call(() => wallets.usdcAccountReady(toWallet(person.wallet!))));
    if (!ready && !wallets.paysFees()) throw invalidRequest("They cannot receive dollars yet.");
    if (!ready && units < MIN_NEW_ACCOUNT_UNITS)
      throw invalidRequest("They have never held dollars, so the first send must be at least $1.");
    const feeUnits = await sendFee(unit, userId);
    await spendable(toWallet(wallet), units + feeUnits);
    const { body, lastValidBlockHeight } = await prepare(
      wallet,
      person.wallet.address,
      units,
      undefined,
      !ready,
      feeUnits,
    );
    const send = await unit((tx) =>
      tx.solanaSend.create({
        data: {
          id: newId("sos"),
          userId,
          kind: "send",
          toAddress: person.wallet!.address,
          units,
          feeUnits,
          activityBody: body,
          lastValidBlockHeight,
        },
      }),
    );
    return {
      send,
      toName: person.user.displayName ?? name,
      feeUnits,
      receive: { amount: dollars(units), currency: "USD" },
    };
  }

  // Paycrest gives every cash-out a new Solana address, with no USDC account yet, and a transfer to it fails.
  // fliq's fee payer opens that account first, then waits until Solana shows it.
  async function ensureUsdcAccount(address: string): Promise<void> {
    const target = { address } as Wallet;
    if (await call(() => wallets.usdcAccountReady(target))) return;
    await call(() => wallets.openUsdcAccount(target));
    for (let attempt = 0; attempt < ACCOUNT_CHECKS; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, ACCOUNT_CHECK_MS));
      if (await call(() => wallets.usdcAccountReady(target))) return;
    }
    throw new ApiError(
      503,
      "chain_unavailable",
      "The cash-out account is still being set up. Try again in a moment.",
    );
  }

  // Partners cap each order by the cash they hold, and Paycrest only answers yes or no, so the cap is found by halving
  // in whole dollars.
  async function largestPayout(
    adapter: ProviderAdapter,
    corridor: Corridor,
    refused: bigint,
  ): Promise<bigint | null> {
    const dollar = 10n ** BigInt(USDC_DECIMALS);
    const takes = (units: bigint) =>
      call(() =>
        adapter.quote({ quoteId: newId("q"), corridor, source: SOURCE, amount: { side: "send", units } }),
      ).then(
        () => true,
        () => false,
      );
    let high = refused / dollar;
    if (high * dollar === refused) high -= 1n;
    if (high < 1n || !(await takes(dollar))) return null;
    let low = 1n;
    for (let probe = 0; probe < PAYOUT_CAP_PROBES && low < high; probe++) {
      const middle = (low + high + 1n) / 2n;
      if (await takes(middle * dollar)) low = middle;
      else high = middle - 1n;
    }
    return low * dollar;
  }

  // The country comes from the institution code; mobile money or bank from the provider's own list for that country.
  async function corridorOf(adapter: ProviderAdapter, institutionCode: string): Promise<Corridor> {
    const country = countryOfInstitution(institutionCode);
    const currency = CASH_OUT_CURRENCY[country];
    if (!currency) throw new ApiError(422, "no_route", "fliq can't pay out to this country yet.");
    // A list that can't be read only costs the mobile money hint: the order still names the institution.
    const listed = await Promise.resolve()
      .then(() => adapter.institutions(country))
      .catch(() => []);
    const type = listed.find((item) => item.code === institutionCode)?.type;
    return { country, currency, payoutType: type === "mobile_money" ? "mobile_money" : "bank" };
  }

  async function cashOutTo(unit: Unit, userId: string, recipientId: string, units: bigint): Promise<Draft> {
    if (!cashOut) throw new ApiError(503, "route_unavailable", "Cash-out is not available right now.");
    const { wallet, recipient } = await unit(async (tx) => ({
      wallet: await walletOf(tx, userId),
      recipient: await tx.recipient.findFirst({ where: { id: recipientId, userId, deletedAt: null } }),
    }));
    if (!recipient) throw notFound("No such recipient.");
    await spendable(toWallet(wallet), units);

    const corridor = await corridorOf(cashOut, recipient.institutionCode);
    const cashOutId = newId("coo");
    const accountName = decrypt(recipient.nameCipher, config.dataKey);
    // Paycrest lists a currency even when no partner takes it right now (Ghana and Zambia, 17 Dec), or not this much.
    const quote = await call(() =>
      cashOut.quote({
        quoteId: newId("q"),
        corridor,
        source: SOURCE,
        amount: { side: "send", units },
      }),
    ).catch(async (error) => {
      if (!(error instanceof ProviderError && error.kind === "not_supported")) throw error;
      const most = await largestPayout(cashOut, corridor, units);
      if (most === null)
        throw new ApiError(
          422,
          "no_route",
          `No payout partner takes ${corridor.currency} right now. Try again later.`,
        );
      throw new ApiError(
        422,
        "no_route",
        `The most a payout partner takes to ${corridor.currency} right now is $${wholeDollars(most)}.`,
        { max_amount: most.toString() },
      );
    });
    const order = await call(() =>
      cashOut.createOrder({
        payoutId: cashOutId,
        quote,
        corridor,
        source: SOURCE,
        recipient: {
          institutionCode: recipient.institutionCode,
          accountNumber: decrypt(recipient.accountCipher, config.dataKey),
          accountName,
        },
        refundAddress: wallet.address,
      }),
    );
    const funding = order.funding;
    if (funding.kind !== "deposit_address" || funding.chain !== "solana")
      throw new ApiError(502, "provider_rejected", "The provider asked to be paid another way.");
    if (!funding.validUntil)
      throw new ApiError(502, "provider_rejected", "The provider gave no deadline for this cash-out.");
    if (funding.units < units || funding.units > units + (units * MAX_FEE_BPS) / 10_000n)
      throw new ApiError(502, "provider_rejected", "The provider asked for an unexpected amount.");
    await spendable(toWallet(wallet), funding.units);
    // With fliq's fee payer, the account is opened inside the send the user signs, so a draft that is never approved
    // costs fliq nothing. Opening it here would let anyone drain the fee payer by starting cash-outs.
    if (!wallets.paysFees()) await ensureUsdcAccount(funding.address);
    const { body, lastValidBlockHeight } = await prepare(
      wallet,
      funding.address,
      funding.units,
      funding.memo,
      wallets.paysFees(),
    );
    const validUntil = funding.validUntil;

    const send = await unit(async (tx) => {
      await tx.solanaCashOut.create({
        data: {
          id: cashOutId,
          userId,
          recipientId: recipient.id,
          provider: cashOut.id,
          providerOrderId: order.providerOrderId,
          currency: corridor.currency,
          amountUnits: units,
          amountOutMinor: quote.receiveMinorUnits,
          rate: quote.rate,
          receiveAddress: funding.address,
          transferUnits: funding.units,
          memo: funding.memo ?? null,
          validUntil,
        },
      });
      return tx.solanaSend.create({
        data: {
          id: newId("sos"),
          userId,
          kind: "cash_out",
          toAddress: funding.address,
          units: funding.units,
          memo: funding.memo ?? null,
          activityBody: body,
          lastValidBlockHeight,
          cashOutId,
        },
      });
    });
    return {
      send,
      toName: accountName,
      feeUnits: funding.units - units,
      receive: { amount: formatUnits(quote.receiveMinorUnits, 2), currency: corridor.currency },
    };
  }

  return {
    // Runs inside the signup transaction, so a wallet Turnkey refuses to create fails the signup and it can be retried.
    provision(tx: Db, userId: string, credential: unknown): Promise<SolanaWallet> {
      return attach(tx, { userId, attestation: attestationFrom(credential) });
    },

    // A Google account has no passkey: the phone's own key is the wallet's root key, so it is active from the start
    // and signs sends the way an approved iPhone key does. Runs inside the sign-in transaction, like provision.
    async provisionWithGoogle(tx: Db, userId: string, key: GoogleKey): Promise<SolanaWallet> {
      const wallet = await attach(tx, {
        userId,
        apiKey: { publicKey: key.publicKey },
        oauth: { oidcToken: key.idToken },
      });
      await activateKey(tx, userId, key.publicKey);
      return wallet;
    },

    // A Google account on a new phone: Turnkey adds the phone's key once it has checked the id token itself. A key
    // this user already has is left alone. Only for wallets a Google account opened, never a passkey's.
    async addGoogleKey(tx: Db, userId: string, key: GoogleKey): Promise<void> {
      const known = await tx.solanaDeviceKey.findUnique({
        where: { userId_publicKey: { userId, publicKey: key.publicKey } },
      });
      if (known?.state === "active") return;
      const passkeys = await tx.passkeyCredential.count({ where: { userId } });
      if (passkeys > 0) return;
      const wallet = await walletOf(tx, userId);
      await call(() =>
        wallets.addGoogleKey(toWallet(wallet), { oidcToken: key.idToken, publicKey: key.publicKey }),
      );
      await activateKey(tx, userId, key.publicKey);
    },

    // Opening a USDC account costs fliq's fee payer about 0.002 SOL, so it is never done at signup, where anyone could
    // repeat it for free. It is done when money is about to arrive: the receive screen, a top-up, a deposit or a
    // pay link. Once open the account stays open, so each wallet costs fliq this at most once. Waits up to about 15
    // seconds for Solana to show the account; the sweep keeps trying after that.
    async ensureReceiving(unit: Unit, userId: string): Promise<void> {
      const wallet = await unit((tx) => tx.solanaWallet.findUnique({ where: { userId } }));
      if (!wallet || wallet.usdcAccountReady) return;
      const outcome = await openOne(unit, wallet).catch(() => "skipped" as const);
      if (outcome !== "sent") return;
      for (let attempt = 0; attempt < ACCOUNT_CHECKS; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, ACCOUNT_CHECK_MS));
        if (await wallets.usdcAccountReady(toWallet(wallet)).catch(() => false)) {
          await unit((tx) =>
            tx.solanaWallet.update({ where: { id: wallet.id }, data: { usdcAccountReady: true } }),
          );
          return;
        }
      }
    },

    // Cash-outs the user approved more than afterMs ago that the bank has still not been paid for. Normal is under
    // two minutes; only the last two hours are looked at, so a restart does not repeat old news.
    async slowCashOuts(unit: Unit, afterMs: number): Promise<{ id: string; state: string }[]> {
      return unit((tx) =>
        tx.solanaCashOut.findMany({
          where: {
            state: { in: ["funding", "with_provider", "paying_out"] },
            createdAt: {
              lt: new Date(now().getTime() - afterMs),
              gt: new Date(now().getTime() - 2 * 60 * 60_000),
            },
          },
          select: { id: true, state: true },
        }),
      );
    },

    // Marks wallets whose USDC account now exists, opens the rest through fliq's fee payer, and counts the claims
    // of signups that never finished.
    // Asking Paycrest is how fliq hears about a cash-out; without it a paid cash-out would stay "on its way" for
    // good. The sweep asks about every cash-out still open from the last two days; the pass every few seconds passes
    // a short window, so only cash-outs that should be landing right now are asked about that often.
    async pollCashOuts(
      unit: Unit,
      readOrder: (providerOrderId: string) => Promise<OrderSnapshot | null>,
      windowMs: number = CASH_OUT_POLL_MS,
    ): Promise<number> {
      const open = await unit((tx) =>
        tx.solanaCashOut.findMany({
          where: {
            provider: "paycrest",
            state: { in: ["funding", "with_provider", "paying_out", "refunding"] },
            createdAt: { gt: new Date(now().getTime() - windowMs) },
          },
          orderBy: { createdAt: "desc" },
          take: 40,
          select: { providerOrderId: true },
        }),
      );
      let advanced = 0;
      for (const row of open) {
        const order = await readOrder(row.providerOrderId).catch(() => null);
        if (!order) continue;
        const outcome = await unit((tx) =>
          applyCashOutStatus(tx, {
            provider: "paycrest",
            eventId: `poll:${order.providerOrderId}:${order.status}`,
            providerOrderId: order.providerOrderId,
            order,
          }),
        );
        if (outcome === "advanced") advanced++;
      }
      return advanced;
    },

    async sweep(unit: Unit): Promise<{ ready: number; opened: number; orphans: number }> {
      const waiting = await unit((tx) =>
        tx.solanaWallet.findMany({
          // Only wallets that asked to receive: the sweep must not open an account for every signup.
          where: { usdcAccountReady: false, usdcAccountTried: { not: null } },
          orderBy: { createdAt: "asc" },
          take: 50,
        }),
      );
      let ready = 0;
      let opened = 0;
      for (const wallet of waiting) {
        const outcome = await openOne(unit, wallet).catch(() => "skipped" as const);
        if (outcome === "ready") ready += 1;
        if (outcome === "sent") opened += 1;
      }
      const orphans = await unit((tx) =>
        tx.solanaWalletClaim.count({
          where: { attachedAt: null, createdAt: { lt: new Date(now().getTime() - ORPHAN_AFTER_MS) } },
        }),
      );
      return { ready, opened, orphans };
    },

    async getWallet(unit: Unit, userId: string) {
      const wallet = await unit((tx) => walletOf(tx, userId));
      const balance = await call(() => wallets.getBalance(toWallet(wallet)));
      return {
        address: wallet.address,
        balance: dollars(balance),
        can_receive: wallet.usdcAccountReady,
      };
    },

    // homeRate gives the rate shown next to the dollars; absent or failing means home is null.
    async balance(unit: Unit, userId: string, homeRate?: HomeRate) {
      const { wallet, user, arriving } = await unit(async (tx) => ({
        wallet: await walletOf(tx, userId),
        user: await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { homeCurrency: true } }),
        arriving: await tx.solanaTopUp.aggregate({
          where: { userId, state: { in: ["paid_in", "bridging", "bridge_failed"] } },
          _sum: { usdUnits: true },
        }),
      }));
      const units = await call(() => wallets.getBalance(toWallet(wallet)));
      return {
        usd: dollars(units),
        on_the_way_usd: dollars(arriving._sum.usdUnits ?? 0n),
        home: await home(user.homeCurrency, homeRate),
      };
    },

    async draft(unit: Unit, userId: string, input: DraftInput) {
      const units = amountOf(input.usd);
      const to = (input.to ?? {}) as {
        person?: unknown;
        recipient_id?: unknown;
        address?: unknown;
        chain?: unknown;
      };
      const draft =
        typeof to.person === "string"
          ? await sendToPerson(unit, userId, to.person, units)
          : typeof to.recipient_id === "string"
            ? await cashOutTo(unit, userId, to.recipient_id, units)
            : typeof to.address === "string"
              ? typeof to.chain === "string" && to.chain !== "solana"
                ? await sendAcross(unit, userId, to.chain, to.address, units)
                : await sendToAddress(unit, userId, to.address, units)
              : null;
      if (!draft) throw invalidRequest("to must name a person, a recipient_id or an address.");
      return draftView(unit, userId, draft, units);
    },

    // POST /plan/plus: the payment that buys fliq Plus, to approve like any send.
    async buyPlus(unit: Unit, userId: string) {
      const draft = await draftPlus(unit, userId);
      return { ...(await draftView(unit, userId, draft, draft.send.units)), plan_id: draft.planId };
    },

    // Step one of adding this iPhone: the request the passkey approves, once. Asking again for the same key returns
    // the same request, and an active key answers active, so a retry never asks twice.
    async startDeviceKey(unit: Unit, userId: string, input: { public_key?: unknown; name?: unknown }) {
      const publicKey = typeof input.public_key === "string" ? input.public_key.toLowerCase() : "";
      if (!/^0[23][0-9a-f]{64}$/.test(publicKey))
        throw invalidRequest("public_key must be a compressed P-256 key.");
      const name = (typeof input.name === "string" && input.name.trim() ? input.name.trim() : "iPhone").slice(
        0,
        40,
      );
      const wallet = await unit((tx) => walletOf(tx, userId));
      const existing = await unit((tx) =>
        tx.solanaDeviceKey.findUnique({ where: { userId_publicKey: { userId, publicKey } } }),
      );
      if (existing && existing.state !== "revoked" && (existing.state === "active" || existing.pendingBody))
        return deviceKeyView(unit, existing, config.rpId);
      const body = await call(() => wallets.deviceKeyBody(toWallet(wallet), publicKey, `fliq ${name}`));
      const row = await unit((tx) =>
        tx.solanaDeviceKey.upsert({
          where: { userId_publicKey: { userId, publicKey } },
          create: { id: newId("sdk"), userId, publicKey, name, pendingBody: body },
          update: { state: "pending", pendingBody: body, apiKeyId: null },
        }),
      );
      return deviceKeyView(unit, row, config.rpId);
    },

    async approveDeviceKey(unit: Unit, userId: string, deviceKeyId: string, stamp: string) {
      if (typeof stamp !== "string" || !stamp) throw invalidRequest("stamp is required.");
      const { row, wallet } = await unit(async (tx) => ({
        row: await tx.solanaDeviceKey.findFirst({ where: { id: deviceKeyId, userId } }),
        wallet: await walletOf(tx, userId),
      }));
      if (!row) throw notFound("No such device key.");
      if (row.state === "active" || !row.pendingBody) return deviceKeyView(unit, row, config.rpId);
      const result = await call(() =>
        wallets.relayOwnerActivity(toWallet(wallet), {
          body: row.pendingBody as string,
          stamp: { header: "X-Stamp-WebAuthn", value: stamp },
        }),
      );
      const apiKeyId = "apiKeyIds" in result ? (result.apiKeyIds[0] ?? null) : null;
      const updated = await unit((tx) =>
        tx.solanaDeviceKey.update({
          where: { id: row.id },
          data: { state: "active", pendingBody: null, apiKeyId },
        }),
      );
      return deviceKeyView(unit, updated, config.rpId);
    },

    // A prepared send goes stale in about 30 seconds, sooner than a person may take to read Confirm, so the app asks for
    // a fresh one right before Face ID. Who is paid, how much and the provider order all stay as drafted.
    async renew(unit: Unit, userId: string, sendId: string) {
      const { send, cashOutRow, credentials } = await unit(async (tx) => {
        const row = await tx.solanaSend.findFirst({ where: { id: sendId, userId } });
        return {
          send: row,
          cashOutRow: row?.cashOutId
            ? await tx.solanaCashOut.findUnique({ where: { id: row.cashOutId } })
            : null,
          credentials: await tx.passkeyCredential.findMany({
            where: { userId },
            select: { credentialId: true },
          }),
        };
      });
      if (!send) throw notFound("No such send.");
      if (send.state !== "prepared") throw conflict("This send was already approved.");
      // The provider stops watching its address then: dollars sent later would need a refund.
      if (cashOutRow && cashOutRow.validUntil.getTime() - now().getTime() < ORDER_MARGIN_MS) throw expired();
      const body = JSON.parse(send.activityBody) as {
        timestampMs: string;
        parameters: { unsignedTransaction: string; recentBlockhash?: string };
      };
      const fresh = await call(() => wallets.renew(body.parameters.unsignedTransaction));
      body.timestampMs = String(now().getTime());
      body.parameters.unsignedTransaction = fresh.unsignedTransaction;
      if (body.parameters.recentBlockhash) body.parameters.recentBlockhash = fresh.recentBlockhash;
      const activityBody = JSON.stringify(body);
      const { count } = await unit((tx) =>
        tx.solanaSend.updateMany({
          where: { id: send.id, state: "prepared" },
          data: { activityBody, lastValidBlockHeight: fresh.lastValidBlockHeight },
        }),
      );
      if (count === 0) throw conflict("This send was already approved.");
      return {
        send_id: send.id,
        approval: {
          body: activityBody,
          rp_id: config.rpId,
          credential_ids: credentials.map((credential) => credential.credentialId),
        },
      };
    },

    // Only the stamp comes from the device: the body is the one stored at prepare, so nothing else can be relayed.
    // stamp is the passkey's; device_stamp is an X-Stamp from this user's active iPhone key, after Face ID.
    async approve(
      unit: Unit,
      userId: string,
      sendId: string,
      input: { stamp?: unknown; device_stamp?: unknown },
    ) {
      const send = await unit((tx) => tx.solanaSend.findFirst({ where: { id: sendId, userId } }));
      if (!send) throw notFound("No such send.");
      if (send.state !== "prepared") return approvalView(await refresh(unit, send));
      const header =
        typeof input.device_stamp === "string" && input.device_stamp ? "X-Stamp" : "X-Stamp-WebAuthn";
      const stamp = header === "X-Stamp" ? (input.device_stamp as string) : input.stamp;
      if (typeof stamp !== "string" || !stamp) throw invalidRequest("stamp is required.");
      if (header === "X-Stamp") {
        const publicKey = stampPublicKey(stamp);
        const device = publicKey
          ? await unit((tx) =>
              tx.solanaDeviceKey.findUnique({
                where: { userId_publicKey: { userId, publicKey: publicKey.toLowerCase() } },
              }),
            )
          : null;
        if (device?.state !== "active") throw conflict("Set up this iPhone for sending again.");
        if (JSON.parse(send.activityBody).type !== SIGN_TX_TYPE)
          throw invalidRequest("This send must be approved with your passkey.");
      }
      // One approval per send: the claim names the exact body, so a second tap, a retry or an approve that raced a
      // renew finds nothing to claim and only reads the send's state.
      const wallet = await unit(async (tx) => {
        const { count } = await tx.solanaSend.updateMany({
          where: { id: send.id, state: "prepared", activityBody: send.activityBody },
          data: { state: "approving" },
        });
        if (count === 0) return null;
        // Moving dollars into or out of Earn keeps them the user's, so it does not count against the daily limit.
        if (!send.kind.startsWith("earn_"))
          await holdSpend(tx, userId, holdRef(send.id), send.units + send.feeUnits, now());
        if (send.cashOutId) await moveCashOut(tx, send.cashOutId, "authorized");
        return walletOf(tx, userId);
      });
      if (!wallet) {
        const current = await unit((tx) => tx.solanaSend.findFirstOrThrow({ where: { id: send.id } }));
        return approvalView(await refresh(unit, current));
      }
      // Nothing reached Solana: the send waits again, renewable, and the dollars are free.
      const waitAgain = () =>
        unit(async (tx) => {
          await releaseSpend(tx, holdRef(send.id));
          if (send.cashOutId)
            await tx.solanaCashOut.updateMany({
              where: { id: send.cashOutId, state: { in: ["authorized", "funding"] } },
              data: { state: "created" },
            });
          await tx.solanaSend.updateMany({
            where: { id: send.id, state: { in: ["approving", "submitted"] } },
            data: { state: "prepared", signature: null, submittedAt: null },
          });
        });
      // It can never land: Solana refused it before it ran.
      const fail = (error: unknown) =>
        unit(async (tx) => {
          await releaseSpend(tx, holdRef(send.id));
          if (send.cashOutId) await moveCashOut(tx, send.cashOutId, "failed");
          await tx.solanaSend.update({
            where: { id: send.id },
            data: { state: "failed", error: error instanceof Error ? error.message : "relay failed" },
          });
        });
      const stamped = {
        body: send.activityBody,
        stamp: { header: header as "X-Stamp" | "X-Stamp-WebAuthn", value: stamp },
      };
      const signedBody = JSON.parse(send.activityBody) as {
        type?: string;
        parameters?: { unsignedTransaction?: string };
      };

      if (signedBody.type !== SIGN_TX_TYPE) {
        // Turnkey signs and sends in one call, so an error may still mean it went out: it stays approving for a person.
        try {
          const { sendTransactionStatusId } = await wallets.sendSponsored(toWallet(wallet), stamped);
          const submitted = await unit(async (tx) => {
            if (send.cashOutId) await moveCashOut(tx, send.cashOutId, "funding");
            return tx.solanaSend.update({
              where: { id: send.id },
              data: { state: "submitted", turnkeyStatusId: sendTransactionStatusId, submittedAt: now() },
            });
          });
          return approvalView(submitted);
        } catch (error) {
          console.warn(`send ${send.id} not taken: ${error instanceof Error ? error.message : "unknown"}`);
          if (
            error instanceof TurnkeyError &&
            error.status !== null &&
            error.status >= 400 &&
            error.status < 500
          ) {
            await waitAgain();
            throw asApiError(error);
          }
          console.error(`[solana] sponsored send ${send.id} has an unknown outcome; check it by hand`);
          return approvalView({ ...send, state: "submitted" });
        }
      }

      let signed: { signature: string; wire: string };
      try {
        signed = await wallets.coSign(
          toWallet(wallet),
          stamped,
          signedBody.parameters?.unsignedTransaction ?? "",
        );
      } catch (error) {
        // Not signed by both, so nothing can be sent: a wrong passkey or a busy Turnkey leaves the send to try again.
        console.warn(`send ${send.id} not signed: ${error instanceof Error ? error.message : "unknown"}`);
        await waitAgain();
        throw asApiError(error);
      }
      // Stored before it is sent, so a reply lost on the way back can be looked up by its signature.
      let submitted: SolanaSend;
      try {
        submitted = await unit(async (tx) => {
          if (send.cashOutId) await moveCashOut(tx, send.cashOutId, "funding");
          return tx.solanaSend.update({
            where: { id: send.id },
            data: { state: "submitted", signature: signed.signature, submittedAt: now() },
          });
        });
      } catch (error) {
        await waitAgain();
        throw asApiError(error);
      }
      try {
        await wallets.broadcast(signed.wire);
      } catch (error) {
        console.warn(`send ${send.id} not taken: ${error instanceof Error ? error.message : "unknown"}`);
        if (error instanceof SolanaError && error.code === "expired") {
          await waitAgain();
          throw expired();
        }
        if (error instanceof SolanaError && error.code === "rejected") {
          await fail(error);
          throw new ApiError(
            503,
            "chain_unavailable",
            "The network didn't take this send. Try again shortly.",
          );
        }
        // No answer: it may have gone out. It stays submitted and its signature settles it, landed or expired.
      }
      return approvalView(submitted);
    },

    async getSend(unit: Unit, userId: string, sendId: string) {
      const send = await unit((tx) => tx.solanaSend.findFirst({ where: { id: sendId, userId } }));
      if (!send) throw notFound("No such send.");
      return sendView(await refresh(unit, send));
    },

    // Sends are settled here too, not only when their sender looks: an approval cut off before it was signed goes
    // back to waiting, and a submitted one is confirmed or failed by its signature.
    async settleSends(unit: Unit) {
      const stale = new Date(now().getTime() - SETTLE_AFTER_MS);
      const stuck = await unit((tx) =>
        tx.solanaSend.findMany({
          where: { state: "approving", signature: null, turnkeyStatusId: null, updatedAt: { lt: stale } },
          take: 50,
        }),
      );
      for (const send of stuck)
        await unit(async (tx) => {
          const { count } = await tx.solanaSend.updateMany({
            where: { id: send.id, state: "approving", signature: null },
            data: { state: "prepared" },
          });
          if (count === 0) return;
          await releaseSpend(tx, holdRef(send.id));
          if (send.cashOutId)
            await tx.solanaCashOut.updateMany({
              where: { id: send.cashOutId, state: "authorized" },
              data: { state: "created" },
            });
        });
      const open = await unit((tx) =>
        tx.solanaSend.findMany({
          where: { state: "submitted", submittedAt: { lt: stale } },
          orderBy: { submittedAt: "asc" },
          take: 50,
        }),
      );
      for (const send of open) await refresh(unit, send).catch(() => undefined);
      return { reset: stuck.length, checked: open.length };
    },

    async getCashOut(unit: Unit, userId: string, cashOutId: string) {
      const row = await unit((tx) => tx.solanaCashOut.findFirst({ where: { id: cashOutId, userId } }));
      if (!row) throw notFound("No such cash-out.");
      return cashOutView(row);
    },
  };
}

// The order is found by its provider id; Paycrest also echoes our cash-out id as the reference.
export async function applyCashOutStatus(
  tx: Db,
  signal: {
    provider: string;
    eventId: string;
    providerOrderId?: string;
    reference?: string;
    order: OrderStatus;
  },
): Promise<string | null> {
  const row = await tx.solanaCashOut.findFirst({
    where: {
      provider: signal.provider,
      OR: [
        ...(signal.providerOrderId ? [{ providerOrderId: signal.providerOrderId }] : []),
        ...(signal.reference ? [{ id: signal.reference }] : []),
      ],
    },
  });
  if (!row) return null;
  const target = cashOutTarget(signal.order);
  if (!target) return "ignored";
  const fresh = await tx.inbox.createMany({
    data: [{ consumer: signal.provider, messageId: signal.eventId }],
    skipDuplicates: true,
  });
  if (fresh.count === 0) return "duplicate";
  const fiatReference = signal.order.status === "paid" ? signal.order.fiatReference : undefined;
  return (await moveCashOut(tx, row.id, target, fiatReference)) ? "advanced" : "ignored";
}

// Paycrest delivers the naira at "validated", which the adapter already reads as paid (docs/adr/0002).
function cashOutTarget(order: OrderStatus): string | null {
  switch (order.status) {
    case "awaiting_deposit":
      return null;
    case "deposit_received":
      return "with_provider";
    case "processing":
      return "paying_out";
    case "paid":
      return "settled";
    case "refunding":
      return "refunding";
    case "refunded":
      return "refunded";
    case "failed":
      return order.code === "deposit_expired" ? "expired" : "failed";
  }
}

const ORDER = ["created", "authorized", "funding", "with_provider", "paying_out", "settled"];

async function moveCashOut(tx: Db, id: string, target: string, fiatReference?: string): Promise<boolean> {
  const row = await tx.solanaCashOut.findUniqueOrThrow({ where: { id } });
  if (FINAL_CASH_OUTS.includes(row.state)) return false;
  // A late or repeated event never moves a cash-out back along the happy path.
  if (ORDER.includes(target) && ORDER.indexOf(target) <= ORDER.indexOf(row.state)) return false;
  // Only a cash-out still waiting for its USDC can expire.
  if (target === "expired" && !["created", "authorized", "funding"].includes(row.state)) return false;
  await tx.solanaCashOut.update({
    where: { id },
    data: { state: target, ...(fiatReference ? { fiatReference } : {}) },
  });
  return true;
}

function amountOf(amount: string): bigint {
  const units = typeof amount === "string" ? parseUnits(amount, USDC_DECIMALS) : null;
  if (units === null || units <= 0n) throw invalidRequest('amount must be a dollar amount such as "10.00".');
  return units;
}

export const toWallet = (row: Pick<SolanaWallet, "subOrganizationId" | "walletId" | "address">): Wallet => ({
  subOrganizationId: row.subOrganizationId,
  walletId: row.walletId,
  address: row.address,
});

async function deviceKeyView(unit: Unit, row: SolanaDeviceKey, rpId: string) {
  const credentials = row.pendingBody
    ? await unit((tx) =>
        tx.passkeyCredential.findMany({ where: { userId: row.userId }, select: { credentialId: true } }),
      )
    : [];
  return {
    device_key_id: row.id,
    state: row.state,
    // The passkey stamps this exact string once; null once the key is active.
    approval: row.pendingBody
      ? { body: row.pendingBody, rp_id: rpId, credential_ids: credentials.map((c) => c.credentialId) }
      : null,
  };
}

// The web shows three states: on its way, done, or failed and nothing moved.
function approvalView(send: SolanaSend) {
  const state = send.state === "confirmed" ? "done" : send.state === "failed" ? "failed" : "sending";
  return { send_id: send.id, state };
}

function sendView(send: SolanaSend) {
  return {
    send_id: send.id,
    kind: send.kind,
    to: send.toAddress,
    amount: dollars(send.units),
    state: send.state,
    signature: send.signature,
    // The device stamps this exact string with the passkey and returns only the stamp.
    sign: send.state === "prepared" ? { body: send.activityBody } : null,
    created_at: send.createdAt.toISOString(),
  };
}

function cashOutView(row: SolanaCashOut) {
  return {
    cash_out_id: row.id,
    state: row.state,
    amount: dollars(row.amountUnits),
    total: dollars(row.transferUnits),
    currency: row.currency,
    amount_out_minor: row.amountOutMinor.toString(),
    rate: row.rate,
    fiat_reference: row.fiatReference,
    valid_until: row.validUntil.toISOString(),
    created_at: row.createdAt.toISOString(),
  };
}

// The WebAuthn registration response, as the browser or the iPhone returns it, in Turnkey's attestation shape.
export function attestationFrom(credential: unknown): PasskeyAttestation {
  const value = credential as {
    id?: unknown;
    response?: { attestationObject?: unknown; clientDataJSON?: unknown; transports?: unknown };
  } | null;
  const id = value?.id;
  const attestationObject = value?.response?.attestationObject;
  const clientDataJson = value?.response?.clientDataJSON;
  if (typeof id !== "string" || typeof attestationObject !== "string" || typeof clientDataJson !== "string")
    throw invalidRequest("The passkey response is incomplete.");
  let challenge: unknown;
  try {
    challenge = JSON.parse(Buffer.from(clientDataJson, "base64url").toString("utf8")).challenge;
  } catch {
    challenge = undefined;
  }
  if (typeof challenge !== "string") throw invalidRequest("The passkey response has no challenge.");
  const transports = Array.isArray(value?.response?.transports)
    ? (value.response.transports as unknown[])
    : [];
  return {
    authenticatorName: "fliq passkey",
    challenge,
    credentialId: id,
    clientDataJson,
    attestationObject,
    transports: transports
      .filter((item): item is string => typeof item === "string")
      .map((item) => `AUTHENTICATOR_TRANSPORT_${item.toUpperCase()}`),
  };
}

export async function call<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw asApiError(error);
  }
}

function asApiError(error: unknown): unknown {
  if (error instanceof ApiError) return error;
  if (error instanceof SolanaError) {
    if (error.code === "invalid_address") return invalidRequest("That is not a valid wallet address.");
    if (error.code === "no_usdc_account") return invalidRequest("That wallet cannot receive dollars yet.");
    if (error.code === "invalid_amount") return invalidRequest("The amount must be above zero.");
    return new ApiError(
      503,
      "chain_unavailable",
      "Your balance cannot be read right now. Try again shortly.",
    );
  }
  if (error instanceof TurnkeyError) {
    // Turnkey says why (a policy, gas sponsorship, a stamp from another passkey). Without it a refusal cannot be fixed.
    console.warn(`turnkey refused: http ${error.status ?? "?"} ${error.message}`);
    if (error.status === 400 || error.status === 403) return conflict("The wallet refused this request.");
    return new ApiError(
      503,
      "chain_unavailable",
      "Your wallet is not reachable right now. Try again shortly.",
    );
  }
  return error;
}
