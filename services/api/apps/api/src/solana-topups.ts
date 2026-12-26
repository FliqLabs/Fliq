import type { SolanaTopUp } from "@prisma/client";
import { decrypt, encrypt } from "../../../packages/db/src/crypto.js";
import { newId } from "../../../packages/db/src/ids.js";
import { ProviderError } from "../../../packages/providers/errors.js";
import type { OnrampKyc, PaycrestOnramp } from "../../../packages/providers/paycrest/onramp.js";
import type { OrderSnapshot, OrderStatus } from "../../../packages/providers/types.js";
import { USDC_DECIMALS } from "../../../packages/wallet/index.js";
import { findInstitution } from "../../../packages/providers/institutions/translate.js";
import type { Config } from "./config.js";
import type { Db, Unit } from "./db.js";
import type { TopUpBridge } from "./topup-bridge.js";
import { formatUnits, parseUnits } from "./deposits.js";
import { ApiError, invalidRequest, notFound } from "./errors.js";

export type KycInput = { full_name: string; birth_date: string; bvn?: string; nin?: string };

export type TopUpInput = {
  naira: string;
  refund_recipient_id?: string;
  kyc?: KycInput;
};

export type KycStatus = { status: "required" | "done" };

// ₦5,000,000, inside Paycrest's 10,000 USD per-order limit for NGN to USDC on Base.
export const MAX_TOPUP_NAIRA_MINOR = 500_000_000n;
// ₦2,000, about $1.40: below it the provider's fees take most of the top-up.
export const MIN_TOPUP_NAIRA_MINOR = 200_000n;
const ELEVEN_DIGITS = /^[0-9]{11}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
// reviewing: Paycrest has the naira and is checking it before it sends the dollars.
const ORDER = ["created", "reviewing", "paid_in", "bridging", "delivered"];
const FINAL = ["delivered", "refunded", "expired", "failed", "bridge_failed"];
const POLL_WINDOW_MS = 6 * 60 * 60_000;
// Paycrest: "A review can take several days" and "A held order does not expire". A held top-up is followed for
// this long, or its dollars would land (or its naira go back) with nobody told.
const REVIEW_WINDOW_MS = 45 * 24 * 60 * 60_000;
// A top-up nobody has paid yet is asked about every few seconds only while its bank details are likely still open.
const WAITING_FAST_MS = 10 * 60_000;
const MOVING_FAST_MS = 15 * 60_000;
const EXPIRE_GRACE_MS = 30 * 60_000;
// One pass asks Paycrest about this many top-ups at most, newest first, so a pass stays short.
const POLL_BATCH = 40;

// What changed on a top-up, for the people who have to hear about it.
export type TopUpChange = {
  topUpId: string;
  userId: string;
  state: string;
  usdUnits: bigint;
  reason?: string;
};
const UNAVAILABLE = "Adding money from a bank is not available right now.";

export function createSolanaTopUps(deps: {
  config: Config;
  onramp?: PaycrestOnramp;
  bridge?: TopUpBridge;
  now?: () => Date;
}) {
  const { config, onramp, bridge } = deps;
  const now = deps.now ?? (() => new Date());

  async function saveKyc(tx: Db, userId: string, given: KycInput): Promise<OnrampKyc> {
    const kyc = checkedKyc(given);
    const sealed = {
      fullNameCipher: encrypt(kyc.fullName, config.dataKey),
      birthDateCipher: encrypt(kyc.birthDate, config.dataKey),
      idTypeCipher: encrypt(kyc.idDocument.type, config.dataKey),
      idNumberCipher: encrypt(kyc.idDocument.number, config.dataKey),
    };
    await tx.kycProfile.upsert({ where: { userId }, create: { userId, ...sealed }, update: sealed });
    return kyc;
  }

  async function kycFor(tx: Db, userId: string, given: TopUpInput["kyc"]): Promise<OnrampKyc> {
    if (given) return saveKyc(tx, userId, given);
    const profile = await tx.kycProfile.findUnique({ where: { userId } });
    if (!profile)
      throw new ApiError(
        422,
        "kyc_required",
        "Add your full name, date of birth and BVN or NIN once to pay in naira.",
      );
    return {
      fullName: decrypt(profile.fullNameCipher, config.dataKey),
      birthDate: decrypt(profile.birthDateCipher, config.dataKey),
      idDocument: {
        type: decrypt(profile.idTypeCipher, config.dataKey) as OnrampKyc["idDocument"]["type"],
        number: decrypt(profile.idNumberCipher, config.dataKey),
      },
    };
  }

  // Paycrest refunds failed naira to a bank account in the payer's own name. Only an account the user marked as
  // theirs is used: someone they once paid must never be where their money is sent back.
  async function refundAccountFor(tx: Db, userId: string, recipientId: string | undefined) {
    const row = await tx.recipient.findFirst({
      where: {
        userId,
        own: true,
        savedAt: { not: null },
        deletedAt: null,
        ...(recipientId ? { id: recipientId } : {}),
      },
      orderBy: [{ isDefault: "desc" }, { savedAt: "desc" }],
    });
    if (!row) {
      if (recipientId) throw notFound("No saved account of yours with that id.");
      throw new ApiError(
        422,
        "refund_account_required",
        "Add your own bank account and mark it as yours first. A top-up that fails is sent back there.",
      );
    }
    // Saved banks keep fliq's code (the NIP code, such as 058); Paycrest wants its own (GTBINGLA).
    const institutionCode = findInstitution(row.institutionCode)?.providers.paycrest;
    if (!institutionCode)
      throw new ApiError(
        422,
        "refund_account_required",
        "Our naira partner can't send refunds to that bank. Save your own account at another bank.",
      );
    return {
      institutionCode,
      accountNumber: decrypt(row.accountCipher, config.dataKey),
      accountName: decrypt(row.nameCipher, config.dataKey),
    };
  }

  // The hop can only burn what Paycrest delivered. Orders made before the amount was read from Paycrest promised
  // the rate's figure, which is higher than what lands after Paycrest's fee.
  async function matchDelivered(unit: Unit, providerOrderId: string): Promise<boolean> {
    const delivered = await onramp?.deliveredUnits(providerOrderId).catch(() => null);
    if (!delivered) return false;
    return unit(async (tx) => {
      const row = await tx.solanaTopUp.findUnique({ where: { providerOrderId } });
      if (!row || row.hopUnits === null || row.hopUnits <= delivered || row.bridgeTxHash) return false;
      const fee = row.hopUnits - row.usdUnits;
      await tx.solanaTopUp.update({
        where: { id: row.id },
        data: {
          hopUnits: delivered,
          usdUnits: centsDown(delivered - fee),
          // One left for ops only because it waited for more than was delivered goes back to the bridge.
          ...(row.state === "bridge_failed" && row.bridgeError === "hop_short"
            ? { state: "bridging", bridgeError: null, bridgeStartedAt: now() }
            : {}),
        },
      });
      return true;
    });
  }

  return {
    async kycStatus(unit: Unit, userId: string): Promise<KycStatus> {
      const profile = await unit((tx) =>
        tx.kycProfile.findUnique({ where: { userId }, select: { userId: true } }),
      );
      return { status: profile ? "done" : "required" };
    },

    async saveKyc(unit: Unit, userId: string, input: KycInput): Promise<KycStatus> {
      await unit((tx) => saveKyc(tx, userId, input ?? ({} as KycInput)));
      return { status: "done" };
    },

    async create(unit: Unit, userId: string, input: TopUpInput) {
      if (!onramp) throw new ApiError(503, "route_unavailable", UNAVAILABLE);
      const nairaMinor = nairaOf(input.naira);
      // KYC is kept in its own transaction, so a later refusal does not make the user type it again.
      const kyc = await unit((tx) => kycFor(tx, userId, input.kyc));
      const { wallet, refundAccount } = await unit(async (tx) => ({
        wallet: await tx.solanaWallet.findUnique({ where: { userId } }),
        refundAccount: await refundAccountFor(tx, userId, input.refund_recipient_id),
      }));
      if (!wallet) throw notFound("This account has no wallet yet.");
      if (!wallet.usdcAccountReady)
        throw new ApiError(
          422,
          "cannot_receive_yet",
          "Your account cannot receive money yet. Try again in a minute.",
        );

      const id = newId("stu");
      const request = { reference: id, nairaMinor, refundAccount, kyc };
      // Paycrest delivers USDC on Solana itself (it bridges through Base on its side), straight into the wallet.
      // Only when it refuses that route for lack of liquidity does the order go to fliq's Base hop and Circle.
      let viaHop = false;
      const order = await onramp
        .createOrder({ ...request, recipient: { address: wallet.address, network: "solana" } })
        .catch(async (error: unknown) => {
          if (!bridge || !noLiquidity(error)) throw topUpError(error);
          viaHop = true;
          return onramp
            .createOrder({ ...request, recipient: { address: bridge.hopAddress, network: "base" } })
            .catch((fallback: unknown) => {
              throw topUpError(fallback);
            });
        });
      const fee = viaHop
        ? await (bridge as TopUpBridge).feeFor(order.usdUnits).catch(() => {
            throw new ApiError(503, "route_unavailable", UNAVAILABLE);
          })
        : 0n;
      const landing = centsDown(order.usdUnits - fee);
      if (landing <= 0n) throw invalidRequest("That is too little to add. Try a larger amount.");
      const row = await unit((tx) =>
        tx.solanaTopUp.create({
          data: {
            id,
            userId,
            provider: "paycrest",
            providerOrderId: order.providerOrderId,
            nairaMinor: order.pay.nairaMinor,
            usdUnits: landing,
            hopUnits: viaHop ? order.usdUnits : null,
            rate: order.rate,
            bankName: order.pay.bankName,
            accountNumber: order.pay.accountNumber,
            accountName: order.pay.accountName,
            payBy: order.pay.validUntil,
          },
        }),
      );
      return topUpView(row);
    },

    async get(unit: Unit, userId: string, topUpId: string) {
      const row = await unit((tx) => tx.solanaTopUp.findFirst({ where: { id: topUpId, userId } }));
      if (!row) throw notFound("No such top-up.");
      return {
        ...topUpView(row),
        state: PUBLIC_STATE[row.state] ?? row.state,
        hold: row.state === "reviewing" ? "review" : null,
        refund_reason: REFUND_STATES.includes(row.state) ? (row.refundReason ?? null) : null,
      };
    },

    // A top-up still open after its pay-by time with no naira seen expires; nothing was paid in.
    // Asking Paycrest is how fliq hears about a top-up; its webhook only makes the next ask come sooner. "all" is the
    // slow sweep: every top-up still open, held ones included. "moving" is the pass every few seconds: top-ups whose
    // money is on its way, and ones just made whose owner is probably paying right now.
    async pollOpen(
      unit: Unit,
      readOrder: (providerOrderId: string) => Promise<OrderSnapshot | null>,
      scope: "all" | "moving" = "all",
      onChange: (change: TopUpChange) => void = () => undefined,
    ): Promise<number> {
      const at = now().getTime();
      const open = await unit((tx) =>
        tx.solanaTopUp.findMany({
          where: {
            provider: "paycrest",
            OR: [
              ...(scope === "moving"
                ? [
                    // Paid in lasts about a minute; one that has sat longer is left to the slow sweep.
                    { state: "paid_in", updatedAt: { gt: new Date(at - MOVING_FAST_MS) } },
                    { state: "created", createdAt: { gt: new Date(at - WAITING_FAST_MS) } },
                  ]
                : [
                    {
                      state: { in: ["created", "paid_in", "refunding"] },
                      createdAt: { gt: new Date(at - POLL_WINDOW_MS) },
                    },
                    { state: "reviewing", createdAt: { gt: new Date(at - REVIEW_WINDOW_MS) } },
                  ]),
            ],
          },
          orderBy: { createdAt: "desc" },
          take: POLL_BATCH,
          select: { id: true, userId: true, usdUnits: true, providerOrderId: true },
        }),
      );
      let advanced = 0;
      for (const row of open) {
        const order = await readOrder(row.providerOrderId).catch(() => null);
        if (!order) continue;
        const held = order.status === "deposit_received" && order.held;
        const outcome = await unit((tx) =>
          applyTopUpStatus(tx, {
            provider: "paycrest",
            eventId: `poll:${order.providerOrderId}:${order.status}${held ? ":held" : ""}`,
            providerOrderId: order.providerOrderId,
            order,
          }),
        );
        if (outcome !== "advanced") continue;
        advanced++;
        const state = topUpTarget(order);
        const reason = "reason" in order ? order.reason : undefined;
        if (state)
          onChange({
            topUpId: row.id,
            userId: row.userId,
            state,
            usdUnits: row.usdUnits,
            ...(reason ? { reason } : {}),
          });
      }
      return advanced;
    },

    // Top-ups whose naira Paycrest has had for longer than it normally takes (about a minute) and has not delivered.
    async slow(unit: Unit, afterMs: number): Promise<TopUpChange[]> {
      const rows = await unit((tx) =>
        tx.solanaTopUp.findMany({
          where: {
            state: "paid_in",
            updatedAt: {
              lt: new Date(now().getTime() - afterMs),
              gt: new Date(now().getTime() - POLL_WINDOW_MS),
            },
          },
          select: { id: true, userId: true, usdUnits: true, state: true },
        }),
      );
      return rows.map((row) => ({
        topUpId: row.id,
        userId: row.userId,
        state: row.state,
        usdUnits: row.usdUnits,
      }));
    },

    // Paid top-ups not yet burned, whose hop amount may be above what Paycrest delivered.
    async matchDeliveredAmounts(unit: Unit): Promise<number> {
      const rows = await unit((tx) =>
        tx.solanaTopUp.findMany({
          where: {
            provider: "paycrest",
            bridgeTxHash: null,
            OR: [{ state: "bridging" }, { state: "bridge_failed", bridgeError: "hop_short" }],
            createdAt: { gt: new Date(now().getTime() - POLL_WINDOW_MS) },
          },
          select: { providerOrderId: true },
        }),
      );
      let fixed = 0;
      for (const row of rows) if (await matchDelivered(unit, row.providerOrderId)) fixed++;
      return fixed;
    },

    // Paycrest closes an unpaid order itself a few minutes after its pay-by time, and that is what normally expires
    // a top-up. This is the backstop for one Paycrest never closes; it waits well past pay-by, because naira sent
    // in the last minute can still be on its way to Paycrest.
    async expireUnpaid(unit: Unit): Promise<number> {
      const { count } = await unit((tx) =>
        tx.solanaTopUp.updateMany({
          where: { state: "created", payBy: { lt: new Date(now().getTime() - EXPIRE_GRACE_MS) } },
          data: { state: "expired" },
        }),
      );
      return count;
    },
  };
}

export type SolanaTopUps = ReturnType<typeof createSolanaTopUps>;

export async function applyTopUpStatus(
  tx: Db,
  signal: {
    provider: string;
    eventId: string;
    providerOrderId?: string;
    reference?: string;
    order: OrderStatus;
  },
): Promise<string | null> {
  const row = await tx.solanaTopUp.findFirst({
    where: {
      provider: signal.provider,
      OR: [
        ...(signal.providerOrderId ? [{ providerOrderId: signal.providerOrderId }] : []),
        ...(signal.reference ? [{ id: signal.reference }] : []),
      ],
    },
  });
  if (!row) return null;
  const target = topUpTarget(signal.order);
  if (!target) return "ignored";
  const fresh = await tx.inbox.createMany({
    data: [{ consumer: signal.provider, messageId: signal.eventId }],
    skipDuplicates: true,
  });
  if (fresh.count === 0) return "duplicate";
  if (FINAL.includes(row.state)) return "ignored";
  // Once Paycrest has paid the hop, the money is ours to deliver; a later refund or failure event changes nothing.
  if (row.state === "bridging") return "ignored";
  // A hold is news whenever it comes: a top-up already counted as paid in goes back to being checked.
  const heldAfterPaidIn = target === "reviewing" && row.state === "paid_in";
  if (!heldAfterPaidIn && ORDER.includes(target) && ORDER.indexOf(target) <= ORDER.indexOf(row.state))
    return "ignored";
  const reason = "reason" in signal.order ? signal.order.reason : undefined;
  if (target === "delivered" && row.hopUnits !== null) {
    await tx.solanaTopUp.update({
      where: { id: row.id },
      data: { state: "bridging", bridgeStartedAt: new Date() },
    });
    return "advanced";
  }
  await tx.solanaTopUp.update({
    where: { id: row.id },
    data: {
      state: target,
      ...(target === "reviewing" ? { heldAt: new Date() } : {}),
      ...(reason ? { refundReason: reason.slice(0, 60) } : {}),
    },
  });
  return "advanced";
}

// The bridge through Base is fliq's business: to the user the dollars are still on their way. A top-up being checked
// reads paid_in too, for apps that do not know the word; `hold` says the rest.
const PUBLIC_STATE: Record<string, string> = {
  bridging: "paid_in",
  bridge_failed: "paid_in",
  reviewing: "paid_in",
};
const REFUND_STATES = ["refunding", "refunded"];

// Paid in is Paycrest holding the naira; delivered is the USDC at the wallet (or at the hop), never earlier.
export function topUpTarget(order: OrderStatus): string | null {
  switch (order.status) {
    case "awaiting_deposit":
      return null;
    case "deposit_received":
      return order.held ? "reviewing" : "paid_in";
    case "processing":
      return "paid_in";
    case "paid":
      return "delivered";
    case "refunding":
      return "refunding";
    case "refunded":
      return "refunded";
    case "failed":
      return order.code === "deposit_expired" ? "expired" : "failed";
  }
}

function topUpView(row: SolanaTopUp) {
  return {
    topup_id: row.id,
    naira: formatUnits(row.nairaMinor, 2),
    usd: formatUnits(row.usdUnits, USDC_DECIMALS),
    bank_name: row.bankName,
    account_number: row.accountNumber,
    account_name: row.accountName,
    pay_by: row.payBy.toISOString(),
  };
}

// Promised to the cent and rounded down, so the user never sees more than lands.
function centsDown(units: bigint): bigint {
  const cent = 10n ** BigInt(USDC_DECIMALS - 2);
  return units < 0n ? 0n : (units / cent) * cent;
}

function nairaOf(value: string): bigint {
  const minor = typeof value === "string" ? parseUnits(value, 2) : null;
  if (minor === null || minor <= 0n) throw invalidRequest('naira must be an amount such as "20000".');
  if (minor > MAX_TOPUP_NAIRA_MINOR) throw invalidRequest("The most you can add at once is ₦5,000,000.");
  if (minor < MIN_TOPUP_NAIRA_MINOR) throw invalidRequest("The least you can add at once is ₦2,000.");
  return minor;
}

function checkedKyc(given: NonNullable<TopUpInput["kyc"]>): OnrampKyc {
  const fullName = typeof given.full_name === "string" ? given.full_name.trim() : "";
  if (fullName.split(/\s+/).length < 2) throw invalidRequest("Enter your full name as your bank has it.");
  if (typeof given.birth_date !== "string" || !DATE.test(given.birth_date) || !adult(given.birth_date))
    throw invalidRequest("Enter a date of birth for someone 18 or over, as YYYY-MM-DD.");
  if (typeof given.bvn === "string" && ELEVEN_DIGITS.test(given.bvn))
    return { fullName, birthDate: given.birth_date, idDocument: { type: "BVN", number: given.bvn } };
  if (typeof given.nin === "string" && ELEVEN_DIGITS.test(given.nin))
    return { fullName, birthDate: given.birth_date, idDocument: { type: "nationalID", number: given.nin } };
  throw invalidRequest("Enter your 11-digit BVN or NIN.");
}

function adult(birthDate: string): boolean {
  const born = new Date(`${birthDate}T00:00:00Z`);
  if (Number.isNaN(born.getTime())) return false;
  const eighteen = new Date(born);
  eighteen.setUTCFullYear(born.getUTCFullYear() + 18);
  return eighteen.getTime() <= Date.now();
}

function topUpError(error: unknown): unknown {
  if (!(error instanceof ProviderError)) return error;
  if (error.kind === "rejected") {
    // Paycrest says why (a field it wants, an amount, a KYC check). Its reason is kept so a refusal can be told apart.
    console.warn(
      `paycrest refused an on-ramp order: http ${error.httpStatus ?? "?"} ${error.reason ?? "no reason given"}`,
    );
    return new ApiError(422, "provider_rejected", refusal(error.reason));
  }
  return new ApiError(503, "route_unavailable", "Adding money from a bank is not available right now.");
}

function refusal(reason: string | undefined): string {
  const said = reason?.trim().slice(0, 160);
  return said
    ? `Paycrest refused this top-up: ${said}`
    : "Paycrest refused this top-up. Try again in a few minutes.";
}

// Paycrest's words when no provider can fill the order on that route right now.
function noLiquidity(error: unknown): boolean {
  return (
    error instanceof ProviderError &&
    error.kind === "rejected" &&
    /no provider available/i.test(error.reason ?? "")
  );
}
