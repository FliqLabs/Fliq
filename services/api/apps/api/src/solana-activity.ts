import { decrypt } from "../../../packages/db/src/crypto.js";
import { USDC_DECIMALS } from "../../../packages/wallet/index.js";
import { CHAIN_NAMES, OLD_ACCOUNT, shortAddress, type ActivityItem } from "./activity.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { formatUnits } from "./deposits.js";
import { REWARD_PARTY } from "./referrals.js";

type Person = { name: string; nearAccount: string | null; photoUrl: string | null };

const party = (name: string, institution: string | null = null): ActivityItem["party"] => ({
  name,
  near_account: null,
  institution,
  account_last4: null,
  photo_url: null,
});

const personOrElse = (who: Person | undefined, fallback: () => ActivityItem["party"]) =>
  who ? person(who) : fallback();

// A fliq person on the other side: the app threads payments by near_account and shows the photo.
const person = (who: Person): ActivityItem["party"] => ({
  ...party(who.name),
  near_account: who.nearAccount,
  photo_url: who.photoUrl,
});

const item = (
  id: string,
  kind: ActivityItem["kind"],
  status: ActivityItem["status"],
  at: Date,
  who: ActivityItem["party"],
  units: bigint,
  extra: Partial<ActivityItem> = {},
): ActivityItem => ({
  activity_id: `act_${id}`,
  kind,
  status,
  at: at.toISOString(),
  party: who,
  provider: null,
  agent: null,
  local: null,
  usd: formatUnits(units, USDC_DECIMALS),
  token: null,
  seconds: null,
  reason: null,
  ref_id: id,
  tx_hash: null,
  ...extra,
});

// Why a bank top-up is not in the balance: the bank partner is checking it, or sent it back because of who paid.
function topUpReason(row: { state: string; refundReason: string | null }): string | null {
  if (row.state === "reviewing") return "under_review";
  const sentBack = row.state === "refunding" || row.state === "refunded";
  if (sentBack && (row.refundReason === "payer_mismatch" || row.refundReason === "payer_unverified"))
    return row.refundReason;
  return null;
}

// A draft nobody approved, and a top-up nobody paid, are not money, so neither is listed (see #360).
const SEND_STATUS: Record<string, ActivityItem["status"]> = {
  approving: "pending",
  submitted: "pending",
  confirmed: "sent",
  failed: "failed",
};
const CASH_OUT_STATUS: Record<string, ActivityItem["status"]> = {
  authorized: "pending",
  funding: "pending",
  with_provider: "pending",
  paying_out: "pending",
  refunding: "pending",
  settled: "paid",
  refunded: "refunded",
  failed: "failed",
  expired: "expired",
};
const TOP_UP_STATUS: Record<string, ActivityItem["status"]> = {
  reviewing: "pending",
  paid_in: "pending",
  bridging: "pending",
  bridge_failed: "pending",
  refunding: "pending",
  delivered: "received",
  refunded: "refunded",
  failed: "failed",
};

export async function solanaActivity(
  tx: Db,
  config: Config,
  userId: string,
  before: Date | null,
  take: number,
): Promise<ActivityItem[]> {
  const wallet = await tx.solanaWallet.findUnique({ where: { userId } });
  if (!wallet) return [];
  const when = before ? { createdAt: { lte: before } } : {};
  const [sent, received, cashOuts, topUps, moved, rewards] = await Promise.all([
    tx.solanaSend.findMany({
      where: { userId, kind: "send", state: { in: Object.keys(SEND_STATUS) }, ...when },
      orderBy: { createdAt: "desc" },
      take,
    }),
    tx.solanaSend.findMany({
      where: { toAddress: wallet.address, kind: "send", state: { in: ["submitted", "confirmed"] }, ...when },
      orderBy: { createdAt: "desc" },
      take,
    }),
    tx.solanaCashOut.findMany({
      where: { userId, state: { in: Object.keys(CASH_OUT_STATUS) }, ...when },
      orderBy: { createdAt: "desc" },
      take,
    }),
    tx.solanaTopUp.findMany({
      where: { userId, state: { in: Object.keys(TOP_UP_STATUS) }, ...when },
      orderBy: { createdAt: "desc" },
      take,
    }),
    tx.vaultMigrationPayment.findFirst({
      where: { userId, status: { in: ["sending", "paid"] }, units: { gt: 0n }, ...when },
    }),
    tx.referralReward.findMany({
      where: { userId, status: { in: ["sending", "paid"] }, ...when },
      orderBy: { createdAt: "desc" },
      take,
    }),
  ]);

  const names = await namesFor(tx, [
    ...sent.map((row) => ({ address: row.toAddress })),
    ...received.map((row) => ({ userId: row.userId })),
  ]);
  // A send to an outside wallet is shown as that wallet and its network. One to another network went through a swap
  // address, so the wallet it really reached is read from the crossing.
  const crossings = await tx.walletSend.findMany({
    where: { depositAddress: { in: sent.map((row) => row.toAddress) } },
    select: { depositAddress: true, chain: true, toAddress: true },
  });
  const crossed = new Map(crossings.map((row) => [row.depositAddress, row]));
  const walletName = (address: string) => {
    const crossing = crossed.get(address);
    const chain = crossing?.chain ?? "solana";
    return `${CHAIN_NAMES[chain] ?? chain} wallet ${shortAddress(crossing?.toAddress ?? address)}`;
  };
  const recipients = await tx.recipient.findMany({
    where: { id: { in: cashOuts.map((row) => row.recipientId) } },
  });

  return [
    ...sent.map((row) =>
      item(
        row.id,
        "transfer_out",
        SEND_STATUS[row.state] as ActivityItem["status"],
        row.createdAt,
        personOrElse(names.byAddress.get(row.toAddress), () => party(walletName(row.toAddress))),
        row.units,
      ),
    ),
    ...received.map((row) =>
      item(
        `${row.id}_in`,
        "transfer_in",
        row.state === "confirmed" ? "received" : "pending",
        row.createdAt,
        personOrElse(names.byUser.get(row.userId), () => party("someone")),
        row.units,
      ),
    ),
    ...cashOuts.map((row) => {
      const recipient = recipients.find((candidate) => candidate.id === row.recipientId);
      return item(
        row.id,
        "payout",
        CASH_OUT_STATUS[row.state] as ActivityItem["status"],
        row.createdAt,
        party(
          recipient ? decrypt(recipient.nameCipher, config.dataKey) : "your bank",
          recipient?.institutionCode ?? null,
        ),
        row.amountUnits,
        {
          provider: row.provider,
          local: { amount: formatUnits(row.amountOutMinor, 2), currency: row.currency },
        },
      );
    }),
    ...(moved
      ? [
          item(
            `vmp_${moved.userId}`,
            "transfer_in",
            moved.status === "paid" ? "received" : "pending",
            moved.paidAt ?? moved.createdAt,
            party(OLD_ACCOUNT),
            moved.units,
            { tx_hash: moved.signature },
          ),
        ]
      : []),
    ...rewards.map((row) =>
      item(
        row.id,
        "transfer_in",
        row.status === "paid" ? "received" : "pending",
        row.paidAt ?? row.createdAt,
        party(REWARD_PARTY),
        row.units,
        { tx_hash: row.signature },
      ),
    ),
    ...topUps.map((row) =>
      item(
        row.id,
        "deposit",
        TOP_UP_STATUS[row.state] as ActivityItem["status"],
        row.createdAt,
        party("From your bank"),
        row.usdUnits,
        {
          provider: row.provider,
          local: { amount: formatUnits(row.nairaMinor, 2), currency: "NGN" },
          reason: topUpReason(row),
        },
      ),
    ),
  ];
}

async function namesFor(tx: Db, parties: ({ address: string } | { userId: string })[]) {
  const addresses = parties.flatMap((entry) => ("address" in entry ? [entry.address] : []));
  const userIds = parties.flatMap((entry) => ("userId" in entry ? [entry.userId] : []));
  const wallets = await tx.solanaWallet.findMany({ where: { address: { in: addresses } } });
  const users = await tx.user.findMany({
    where: { id: { in: [...userIds, ...wallets.map((wallet) => wallet.userId)] } },
    select: { id: true, displayName: true, nearAccount: true, photoUrl: true },
  });
  const personOf = (id: string): Person | null => {
    const user = users.find((candidate) => candidate.id === id);
    const name = user?.displayName ?? user?.nearAccount?.split(".")[0] ?? null;
    return name ? { name, nearAccount: user?.nearAccount ?? null, photoUrl: user?.photoUrl ?? null } : null;
  };
  const byUser = new Map(userIds.flatMap((id) => (personOf(id) ? [[id, personOf(id)!] as const] : [])));
  const byAddress = new Map(
    wallets.flatMap((wallet) =>
      personOf(wallet.userId) ? [[wallet.address, personOf(wallet.userId)!] as const] : [],
    ),
  );
  return { byUser, byAddress };
}
