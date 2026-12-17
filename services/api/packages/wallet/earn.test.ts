import {
  AccountRole,
  decompileTransactionMessage,
  generateKeyPairSigner,
  getAddressEncoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  type Address,
  type Instruction,
} from "@solana/kit";
import { describe, expect, it } from "vitest";
import {
  JUPITER_LEND_PROGRAM,
  KAMINO_MAIN_MARKET,
  createJupiterVenue,
  decodeKaminoReserve,
  fromJupiterInstruction,
  guard,
  kaminoCollateralFor,
  kaminoLiquidityOf,
  prepareEarnMove,
  type EarnVenue,
} from "./earn";
import { SolanaError, USDC_MINT, type SolanaRpc } from "./solana";

const BLOCKHASH = "4sGjMW1sUnHzSxGspuhpqLDx6wiyjNtZAMdL4VZHirAn";

type Four = [Address, Address, Address, Address];
// Made-up wallets; a count below four still returns four.
async function addresses(_count: number): Promise<Four> {
  return (await Promise.all([1, 2, 3, 4].map(async () => (await generateKeyPairSigner()).address))) as Four;
}

function fakeRpc(existing: Set<string> = new Set()): SolanaRpc {
  return {
    async call(method, params) {
      if (method === "getLatestBlockhash")
        return { value: { blockhash: BLOCKHASH, lastValidBlockHeight: 300 } };
      if (method === "getAccountInfo")
        return { value: existing.has(params[0] as string) ? { data: ["", "base64"] } : null };
      throw new Error(`unexpected ${method}`);
    },
  };
}

function decode(hex: string) {
  const transaction = getTransactionDecoder().decode(Buffer.from(hex, "hex"));
  return decompileTransactionMessage(getCompiledTransactionMessageDecoder().decode(transaction.messageBytes));
}

function venue(receipt: Address, steps: (owner: Address) => Instruction[]): EarnVenue {
  return {
    id: "kamino",
    name: "Test",
    rate: async () => ({ supply: 0.05, rewards: 0, total: 0.05 }),
    position: async () => 0n,
    receiptMint: async () => receipt,
    instructions: async (_direction, owner) => steps(owner),
  };
}

describe("Earn moves", () => {
  it("lets fliq pay the fee and open the receipt account, with the owner signing only the lending step", async () => {
    const [owner, payer, receipt, program] = await addresses(4);
    const step = (who: Address): Instruction => ({
      programAddress: program,
      accounts: [{ address: who, role: AccountRole.WRITABLE_SIGNER }],
      data: new Uint8Array([1]),
    });
    const prepared = await prepareEarnMove(
      fakeRpc(),
      venue(receipt, (who) => [step(who)]),
      {
        owner,
        feePayer: payer,
        direction: "in",
        units: 5_000_000n,
      },
    );
    const message = decode(prepared.unsignedTransaction);
    expect(message.feePayer.address).toBe(payer);
    expect(prepared.signWiths).toEqual([owner]);
    // Compute budget, the receipt account fliq pays for, then the venue's own step.
    expect(message.instructions).toHaveLength(3);
    expect(message.instructions[1]?.accounts?.[0]?.address).toBe(payer);
    expect(message.instructions[2]?.programAddress).toBe(program);
  });

  it("does not open the receipt account again once it exists", async () => {
    const [owner, payer, receipt, program] = await addresses(4);
    const { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } = await import("@solana-program/token");
    const [ata] = await findAssociatedTokenPda({ owner, mint: receipt, tokenProgram: TOKEN_PROGRAM_ADDRESS });
    const prepared = await prepareEarnMove(
      fakeRpc(new Set([ata])),
      venue(receipt, () => [{ programAddress: program, data: new Uint8Array([1]) }]),
      { owner, feePayer: payer, direction: "in", units: 1_000_000n },
    );
    expect(decode(prepared.unsignedTransaction).instructions).toHaveLength(2);
  });

  it("refuses a lending step that names fliq's fee payer", async () => {
    const [payer, program] = await addresses(2);
    expect(() =>
      guard([{ programAddress: program, accounts: [{ address: payer, role: AccountRole.WRITABLE }] }], payer),
    ).toThrow(SolanaError);
  });

  it("refuses a zero amount", async () => {
    const [owner, payer, receipt] = await addresses(3);
    await expect(
      prepareEarnMove(
        fakeRpc(),
        venue(receipt, () => []),
        { owner, feePayer: payer, direction: "in", units: 0n },
      ),
    ).rejects.toThrow("above zero");
  });
});

describe("Kamino reserve", () => {
  function reserveBytes(input: {
    market: Address;
    mint: Address;
    available: bigint;
    borrowedSf: bigint;
    collateralSupply: bigint;
  }): Uint8Array {
    const data = new Uint8Array(5256);
    const view = new DataView(data.buffer);
    const encoder = getAddressEncoder();
    data.set(encoder.encode(input.market) as Uint8Array, 32);
    data.set(encoder.encode(input.mint) as Uint8Array, 128);
    view.setBigUint64(224, input.available, true);
    view.setBigUint64(232, input.borrowedSf & ((1n << 64n) - 1n), true);
    view.setBigUint64(240, input.borrowedSf >> 64n, true);
    view.setBigUint64(2592, input.collateralSupply, true);
    return data;
  }

  it("values kUSDC at the reserve's rate and rounds a withdrawal up so it returns at least what was asked", () => {
    // 1,000 USDC available and 500 lent out, backed by 1,200 kUSDC: 1 kUSDC is 1.25 USDC.
    const reserve = decodeKaminoReserve(
      reserveBytes({
        market: KAMINO_MAIN_MARKET,
        mint: USDC_MINT,
        available: 1_000_000_000n,
        borrowedSf: 500_000_000n << 60n,
        collateralSupply: 1_200_000_000n,
      }),
    );
    expect(kaminoLiquidityOf(reserve, 4_000_000n)).toBe(5_000_000n);
    const collateral = kaminoCollateralFor(reserve, 3_000_001n);
    expect(kaminoLiquidityOf(reserve, collateral)).toBeGreaterThanOrEqual(3_000_001n);
  });

  it("refuses an account that is not the main market's USDC reserve", async () => {
    const [other] = await addresses(1);
    expect(() =>
      decodeKaminoReserve(
        reserveBytes({ market: other, mint: USDC_MINT, available: 1n, borrowedSf: 0n, collateralSupply: 1n }),
      ),
    ).toThrow("layout changed");
  });
});

describe("Jupiter Lend", () => {
  it("keeps only the owner as signer and only Jupiter's lending program", async () => {
    const [owner, other, account] = await addresses(3);
    const step = fromJupiterInstruction(
      {
        programId: JUPITER_LEND_PROGRAM,
        accounts: [
          { pubkey: owner, isSigner: true, isWritable: true },
          { pubkey: account, isSigner: false, isWritable: false },
        ],
        data: Buffer.from([7, 8]).toString("base64"),
      },
      owner,
    );
    expect(step.accounts?.map((meta) => meta.role)).toEqual([
      AccountRole.WRITABLE_SIGNER,
      AccountRole.READONLY,
    ]);
    expect(Array.from((step.data ?? new Uint8Array()) as Uint8Array)).toEqual([7, 8]);
    expect(() =>
      fromJupiterInstruction(
        {
          programId: JUPITER_LEND_PROGRAM,
          accounts: [{ pubkey: other, isSigner: true, isWritable: true }],
          data: "",
        },
        owner,
      ),
    ).toThrow("another signer");
    expect(() => fromJupiterInstruction({ programId: account, accounts: [], data: "" }, owner)).toThrow(
      "another program",
    );
  });

  it("reads the USDC pool's rates in basis points", async () => {
    const [jl] = await addresses(1);
    const doFetch = (async () =>
      new Response(
        JSON.stringify([
          {
            address: jl,
            assetAddress: USDC_MINT,
            totalAssets: "110",
            totalSupply: "100",
            supplyRate: "276",
            rewardsRate: 27,
          },
        ]),
      )) as unknown as typeof fetch;
    const rate = await createJupiterVenue({ rpc: fakeRpc(), fetch: doFetch }).rate();
    expect(rate.supply).toBeCloseTo(0.0276);
    expect(rate.total).toBeCloseTo(0.0303);
  });
});
