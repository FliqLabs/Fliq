import { generateKeyPairSigner } from "@solana/kit";
import { describe, expect, it } from "vitest";
import type { EarnVenue } from "../../../packages/wallet/earn.js";
import type { WalletService } from "../../../packages/wallet/index.js";
import type { SolanaRpc } from "../../../packages/wallet/solana.js";
import type { Config } from "./config.js";
import type { Db, Unit } from "./db.js";
import { createEarn, earnAccessFrom } from "./earn.js";

const BLOCKHASH = "4sGjMW1sUnHzSxGspuhpqLDx6wiyjNtZAMdL4VZHirAn";
const config = { nearRootAccount: "fliq.near", rpId: "fliq.cash" } as Config;

async function setup(input: { held?: bigint; balance?: bigint; confirmed?: { kind: string; units: bigint }[] } = {}) {
  const [owner, payer, receipt] = await Promise.all([1, 2, 3].map(async () => (await generateKeyPairSigner()).address));
  const created: Record<string, unknown>[] = [];
  const tx = {
    user: { findUnique: async () => ({ nearAccount: "ada.fliq.near" }) },
    solanaWallet: {
      findUnique: async () => ({ userId: "usr_1", address: owner, subOrganizationId: "sub_1", walletId: "w_1" }),
    },
    solanaSend: {
      findMany: async () => (input.confirmed ?? []).map((row) => ({ ...row, toAddress: "kamino" })),
      create: async ({ data }: { data: Record<string, unknown> }) => {
        created.push(data);
        return data;
      },
    },
    passkeyCredential: { findMany: async () => [{ credentialId: "cred_1" }] },
  } as unknown as Db;
  const unit: Unit = (work) => work(tx);
  const venue: EarnVenue = {
    id: "kamino",
    name: "Kamino",
    rate: async () => ({ supply: 0.08, rewards: 0, total: 0.08 }),
    position: async () => input.held ?? 0n,
    receiptMint: async () => receipt!,
    instructions: async () => [],
  };
  const wallets = {
    paysFees: () => true,
    feePayerAddress: async () => payer!,
    getBalance: async () => input.balance ?? 0n,
  } as unknown as WalletService;
  const rpc: SolanaRpc = {
    async call(method) {
      if (method === "getLatestBlockhash") return { value: { blockhash: BLOCKHASH, lastValidBlockHeight: 300 } };
      if (method === "getAccountInfo") return { value: { data: ["", "base64"] } };
      throw new Error(`unexpected ${method}`);
    },
  };
  const earn = (names: string) =>
    createEarn({ config, wallets, rpc, access: earnAccessFrom({ FLIQ_EARN_NAMES: names }), venues: [venue] });
  return { earn, unit, created };
}

describe("Earn", () => {
  it("stays closed to people who are not named, and opens for those who are", async () => {
    const { earn, unit } = await setup();
    expect((await earn("").overview(unit, "usr_1")).enabled).toBe(false);
    expect((await earn("ada").overview(unit, "usr_1")).enabled).toBe(true);
    await expect(earn("").draft(unit, "usr_1", { product: "kamino", direction: "in", usd: "5.00" })).rejects.toThrow(
      "not open",
    );
  });

  it("counts what is above the dollars put in as earned", async () => {
    const { earn, unit } = await setup({
      held: 10_400_000n,
      confirmed: [
        { kind: "earn_in", units: 15_000_000n },
        { kind: "earn_out", units: 5_000_000n },
      ],
    });
    const overview = await earn("ada").overview(unit, "usr_1");
    expect(overview).toMatchObject({ balance_usd: "10.40", earned_usd: "0.40", apy: "0.0800" });
    expect(overview.products[0]).toMatchObject({ id: "kamino", apy: "0.0800", balance_usd: "10.40" });
  });

  it("drafts a move in as a sign-only request, and refuses more than the wallet holds", async () => {
    const { earn, unit, created } = await setup({ balance: 20_000_000n });
    const draft = await earn("ada").draft(unit, "usr_1", { product: "kamino", direction: "in", usd: "5.00" });
    expect(draft).toMatchObject({ to_name: "Kamino", usd: "5.00", fee_usd: "0.00" });
    expect(JSON.parse(draft.approval.body).type).toBe("ACTIVITY_TYPE_SIGN_TRANSACTION_V2");
    expect(created[0]).toMatchObject({ kind: "earn_in", toAddress: "kamino", units: 5_000_000n });
    await expect(
      earn("ada").draft(unit, "usr_1", { product: "kamino", direction: "in", usd: "25.00" }),
    ).rejects.toThrow("You have $20.00");
  });

  it("takes everything out when asked for all, or for a cent short of it", async () => {
    const { earn, unit, created } = await setup({ held: 7_123_456n });
    await earn("ada").draft(unit, "usr_1", { product: "kamino", direction: "out", all: true });
    await earn("ada").draft(unit, "usr_1", { product: "kamino", direction: "out", usd: "7.12" });
    expect(created.map((row) => row.units)).toEqual([7_123_456n, 7_123_456n]);
    await expect(
      earn("ada").draft(unit, "usr_1", { product: "kamino", direction: "out", usd: "9.00" }),
    ).rejects.toThrow("You have $7.12 in Kamino");
  });
});
