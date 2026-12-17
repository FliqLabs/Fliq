import {
  AccountRole,
  address,
  createNoopSigner,
  getAddressDecoder,
  getAddressEncoder,
  getProgramDerivedAddress,
  type AccountMeta,
  type Address,
  type Instruction,
} from "@solana/kit";
import {
  TOKEN_PROGRAM_ADDRESS,
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstruction,
} from "@solana-program/token";
import {
  SolanaError,
  USDC_MINT,
  accountExists,
  compile,
  usdcAccountOf,
  type SolanaRpc,
  type UnsignedSolanaTransaction,
} from "./solana";

// Earn: the user's dollars lent to a Solana lending protocol, and taken back whenever they like. The user's passkey
// signs; fliq's fee payer pays the fee and the rent of the receipt-token account, so the wallet never needs SOL.
// Each product is one venue below. Only USDC is offered: a fliq balance is dollars.

export type EarnProductId = "kamino" | "jupiter";

export type EarnRate = {
  // Yearly rates as fractions (0.0838 is 8.38%). total is what the user is shown.
  supply: number;
  rewards: number;
  total: number;
};

export interface EarnVenue {
  readonly id: EarnProductId;
  readonly name: string;
  rate(): Promise<EarnRate>;
  // What the user's position is worth now, in USDC base units, interest included.
  position(owner: string): Promise<bigint>;
  // Instructions after the receipt-token account exists; units is USDC base units, or "all" to take everything out.
  instructions(direction: "in" | "out", owner: Address, units: bigint | "all"): Promise<Instruction[]>;
  // The token the venue gives for a deposit, whose account fliq opens first.
  receiptMint(): Promise<Address>;
}

export type EarnDeps = { rpc: SolanaRpc; fetch?: typeof fetch; now?: () => number; jupiterApiKey?: string };

const COMPUTE_BUDGET = address("ComputeBudget111111111111111111111111111111");
const INSTRUCTIONS_SYSVAR = address("Sysvar1nstructions1111111111111111111111111");
const SYSTEM_PROGRAM = "11111111111111111111111111111111";
// Refresh plus deposit is well under this; Solana's default of 200k per instruction is not enough for every reserve.
const COMPUTE_UNITS = 400_000;
const RATE_TTL_MS = 60_000;

// Prepares one move into or out of a venue: open the receipt-token account (fliq pays), then the venue's own steps.
export async function prepareEarnMove(
  rpc: SolanaRpc,
  venue: EarnVenue,
  input: { owner: string; feePayer: string; direction: "in" | "out"; units: bigint | "all" },
): Promise<UnsignedSolanaTransaction> {
  if (input.units !== "all" && input.units <= 0n)
    throw new SolanaError("The amount must be above zero", "invalid_amount");
  const owner = address(input.owner);
  const feePayer = address(input.feePayer);
  if (owner === feePayer) throw new SolanaError("The owner cannot pay its own fees here", "invalid_address");
  const mint = await venue.receiptMint();
  const [receipt] = await findAssociatedTokenPda({ owner, mint, tokenProgram: TOKEN_PROGRAM_ADDRESS });
  const instructions: Instruction[] = [computeUnitLimit(COMPUTE_UNITS)];
  if (input.direction === "in" && !(await accountExists(rpc, receipt)))
    instructions.push(
      getCreateAssociatedTokenIdempotentInstruction({
        payer: createNoopSigner(feePayer),
        ata: receipt,
        owner,
        mint,
      }),
    );
  if (input.direction === "out" && !(await accountExists(rpc, await usdcAccountOf(owner))))
    instructions.push(
      getCreateAssociatedTokenIdempotentInstruction({
        payer: createNoopSigner(feePayer),
        ata: await usdcAccountOf(owner),
        owner,
        mint: USDC_MINT,
      }),
    );
  const steps = await venue.instructions(input.direction, owner, input.units);
  guard(steps, feePayer);
  instructions.push(...steps);
  return compile(rpc, feePayer, instructions, owner);
}

// fliq's fee payer signs every Earn transaction, so no venue step may name it: a step that did could spend its SOL.
export function guard(steps: Instruction[], feePayer: Address): void {
  for (const step of steps)
    if ((step.accounts ?? []).some((meta) => meta.address === feePayer))
      throw new SolanaError("A lending step named fliq's fee payer", "invalid_address");
}

function computeUnitLimit(units: number): Instruction {
  const data = new Uint8Array(5);
  data[0] = 2;
  new DataView(data.buffer).setUint32(1, units, true);
  return { programAddress: COMPUTE_BUDGET, data };
}

function cached<T>(ttlMs: number, now: () => number, load: () => Promise<T>): () => Promise<T> {
  let value: { at: number; promise: Promise<T> } | null = null;
  return () => {
    if (value && now() - value.at < ttlMs) return value.promise;
    const promise = load();
    value = { at: now(), promise };
    promise.catch(() => {
      if (value?.promise === promise) value = null;
    });
    return promise;
  };
}

async function tokenBalance(rpc: SolanaRpc, owner: Address, mint: Address): Promise<bigint> {
  const [account] = await findAssociatedTokenPda({ owner, mint, tokenProgram: TOKEN_PROGRAM_ADDRESS });
  try {
    const result = (await rpc.call("getTokenAccountBalance", [account, { commitment: "confirmed" }])) as {
      value?: { amount?: string };
    };
    return BigInt(result.value?.amount ?? "0");
  } catch (error) {
    // An account that does not exist yet holds nothing.
    if (error instanceof SolanaError && /could not find account|invalid param/i.test(error.message))
      return 0n;
    throw error;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Kamino Lend, main market, USDC reserve. Supplying straight to the reserve (deposit_reserve_liquidity) gives
// kUSDC collateral tokens that grow in value; no obligation is opened, so the user pays no rent.
// Offsets are klend's Reserve account as klend-sdk 14.1 decodes it (checked against mainnet on 17 Dec 2026).

export const KLEND_PROGRAM = address("KLend2g3cP87fffoy8q1mQqGKjrxjC8boSyAYavgmjD");
export const KAMINO_MAIN_MARKET = address("7u3HeHxYDLhnCoErrtycNokbQYbWGzLs6JSDqGAv5PfF");
export const KAMINO_USDC_RESERVE = address("D6q6wuQSrifJKZYpR1M8R4YawnLDtDsMmWM1NbBmgJ59");
const KAMINO_API = "https://api.kamino.finance";
const REFRESH_RESERVE = [2, 218, 138, 235, 79, 201, 25, 102];
const DEPOSIT_RESERVE_LIQUIDITY = [169, 201, 30, 126, 6, 205, 102, 68];
const REDEEM_RESERVE_COLLATERAL = [234, 117, 181, 125, 185, 142, 220, 29];
const RESERVE_AT = {
  lendingMarket: 32,
  liquidityMint: 128,
  liquiditySupply: 160,
  totalAvailable: 224,
  borrowedSf: 232,
  protocolFeesSf: 344,
  referrerFeesSf: 360,
  pendingReferrerFeesSf: 376,
  liquidityTokenProgram: 408,
  collateralMint: 2560,
  collateralSupply: 2592,
  scopePrices: 5112,
  switchboardPrice: 5160,
  switchboardTwap: 5192,
  pyth: 5224,
} as const;
const RESERVE_MIN_BYTES = 5256;

export type KaminoReserve = {
  liquidityMint: Address;
  liquiditySupply: Address;
  liquidityTokenProgram: Address;
  collateralMint: Address;
  // The reserve's whole liquidity in 2^60 fixed point, and the kUSDC that stands for it.
  totalLiquiditySf: bigint;
  collateralSupply: bigint;
  oracles: { pyth: Address; switchboardPrice: Address; switchboardTwap: Address; scopePrices: Address };
};

export function decodeKaminoReserve(data: Uint8Array): KaminoReserve {
  if (data.length < RESERVE_MIN_BYTES)
    throw new SolanaError("Kamino's reserve is not the expected size", "rpc");
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const key = (at: number) => addressAt(data, at);
  const u64 = (at: number) => view.getBigUint64(at, true);
  const u128 = (at: number) => u64(at) + (u64(at + 8) << 64n);
  if (key(RESERVE_AT.lendingMarket) !== KAMINO_MAIN_MARKET || key(RESERVE_AT.liquidityMint) !== USDC_MINT)
    throw new SolanaError("Kamino's reserve layout changed", "rpc");
  const totalLiquiditySf =
    (u64(RESERVE_AT.totalAvailable) << 60n) +
    u128(RESERVE_AT.borrowedSf) -
    u128(RESERVE_AT.protocolFeesSf) -
    u128(RESERVE_AT.referrerFeesSf) -
    u128(RESERVE_AT.pendingReferrerFeesSf);
  return {
    liquidityMint: key(RESERVE_AT.liquidityMint),
    liquiditySupply: key(RESERVE_AT.liquiditySupply),
    liquidityTokenProgram: key(RESERVE_AT.liquidityTokenProgram),
    collateralMint: key(RESERVE_AT.collateralMint),
    totalLiquiditySf,
    collateralSupply: u64(RESERVE_AT.collateralSupply),
    oracles: {
      pyth: key(RESERVE_AT.pyth),
      switchboardPrice: key(RESERVE_AT.switchboardPrice),
      switchboardTwap: key(RESERVE_AT.switchboardTwap),
      scopePrices: key(RESERVE_AT.scopePrices),
    },
  };
}

// kUSDC to USDC, rounded down: what the user would get back.
export function kaminoLiquidityOf(reserve: KaminoReserve, collateral: bigint): bigint {
  if (reserve.collateralSupply === 0n) return 0n;
  return (collateral * reserve.totalLiquiditySf) / (reserve.collateralSupply << 60n);
}

// USDC to kUSDC, rounded up, so redeeming it returns at least the amount asked for.
export function kaminoCollateralFor(reserve: KaminoReserve, liquidity: bigint): bigint {
  if (reserve.totalLiquiditySf === 0n) return 0n;
  const numerator = liquidity * (reserve.collateralSupply << 60n);
  return (numerator + reserve.totalLiquiditySf - 1n) / reserve.totalLiquiditySf;
}

export function createKaminoVenue(deps: EarnDeps): EarnVenue {
  const { rpc } = deps;
  const doFetch = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  const readReserve = async (): Promise<KaminoReserve> => {
    const result = (await rpc.call("getAccountInfo", [
      KAMINO_USDC_RESERVE,
      { encoding: "base64", commitment: "confirmed" },
    ])) as { value: { data: [string, string] } | null };
    if (!result.value) throw new SolanaError("Kamino's USDC reserve was not found", "rpc");
    return decodeKaminoReserve(Buffer.from(result.value.data[0], "base64"));
  };
  const reserveNow = cached(5_000, now, readReserve);
  const rate = cached(RATE_TTL_MS, now, async (): Promise<EarnRate> => {
    const response = await doFetch(`${KAMINO_API}/kamino-market/${KAMINO_MAIN_MARKET}/reserves/metrics`);
    if (!response.ok) throw new SolanaError(`Kamino answered ${response.status}`, "rpc");
    const rows = (await response.json()) as { reserve?: string; supplyApy?: string }[];
    const supply = Number(rows.find((row) => row.reserve === KAMINO_USDC_RESERVE)?.supplyApy);
    if (!Number.isFinite(supply)) throw new SolanaError("Kamino gave no rate for USDC", "rpc");
    return { supply, rewards: 0, total: supply };
  });
  const authority = async () =>
    (
      await getProgramDerivedAddress({
        programAddress: KLEND_PROGRAM,
        seeds: ["lma", getAddressEncoder().encode(KAMINO_MAIN_MARKET)],
      })
    )[0];

  return {
    id: "kamino",
    name: "Kamino",
    rate,
    receiptMint: async () => (await reserveNow()).collateralMint,
    async position(owner) {
      const reserve = await reserveNow();
      const collateral = await tokenBalance(rpc, address(owner), reserve.collateralMint);
      return kaminoLiquidityOf(reserve, collateral);
    },
    async instructions(direction, owner, units) {
      const reserve = await readReserve();
      const [userCollateral] = await findAssociatedTokenPda({
        owner,
        mint: reserve.collateralMint,
        tokenProgram: TOKEN_PROGRAM_ADDRESS,
      });
      const userLiquidity = await usdcAccountOf(owner);
      const signer: AccountMeta = { address: owner, role: AccountRole.WRITABLE_SIGNER };
      const optional = (value: Address) => (value === SYSTEM_PROGRAM ? KLEND_PROGRAM : value);
      const refresh: Instruction = {
        programAddress: KLEND_PROGRAM,
        accounts: [
          { address: KAMINO_USDC_RESERVE, role: AccountRole.WRITABLE },
          { address: KAMINO_MAIN_MARKET, role: AccountRole.READONLY },
          { address: optional(reserve.oracles.pyth), role: AccountRole.READONLY },
          { address: optional(reserve.oracles.switchboardPrice), role: AccountRole.READONLY },
          { address: optional(reserve.oracles.switchboardTwap), role: AccountRole.READONLY },
          { address: optional(reserve.oracles.scopePrices), role: AccountRole.READONLY },
        ],
        data: new Uint8Array(REFRESH_RESERVE),
      };
      const marketAuthority = await authority();
      if (direction === "in") {
        if (units === "all") throw new SolanaError("Say how much to put in", "invalid_amount");
        return [
          refresh,
          {
            programAddress: KLEND_PROGRAM,
            accounts: [
              signer,
              { address: KAMINO_USDC_RESERVE, role: AccountRole.WRITABLE },
              { address: KAMINO_MAIN_MARKET, role: AccountRole.READONLY },
              { address: marketAuthority, role: AccountRole.READONLY },
              { address: reserve.liquidityMint, role: AccountRole.READONLY },
              { address: reserve.liquiditySupply, role: AccountRole.WRITABLE },
              { address: reserve.collateralMint, role: AccountRole.WRITABLE },
              { address: userLiquidity, role: AccountRole.WRITABLE },
              { address: userCollateral, role: AccountRole.WRITABLE },
              { address: TOKEN_PROGRAM_ADDRESS, role: AccountRole.READONLY },
              { address: reserve.liquidityTokenProgram, role: AccountRole.READONLY },
              { address: INSTRUCTIONS_SYSVAR, role: AccountRole.READONLY },
            ],
            data: withAmount(DEPOSIT_RESERVE_LIQUIDITY, units),
          },
        ];
      }
      const held = await tokenBalance(rpc, owner, reserve.collateralMint);
      const collateral = units === "all" ? held : min(kaminoCollateralFor(reserve, units), held);
      if (collateral <= 0n) throw new SolanaError("There is nothing in Kamino to take out", "invalid_amount");
      return [
        refresh,
        {
          programAddress: KLEND_PROGRAM,
          accounts: [
            signer,
            { address: KAMINO_MAIN_MARKET, role: AccountRole.READONLY },
            { address: KAMINO_USDC_RESERVE, role: AccountRole.WRITABLE },
            { address: marketAuthority, role: AccountRole.READONLY },
            { address: reserve.liquidityMint, role: AccountRole.READONLY },
            { address: reserve.collateralMint, role: AccountRole.WRITABLE },
            { address: reserve.liquiditySupply, role: AccountRole.WRITABLE },
            { address: userCollateral, role: AccountRole.WRITABLE },
            { address: userLiquidity, role: AccountRole.WRITABLE },
            { address: TOKEN_PROGRAM_ADDRESS, role: AccountRole.READONLY },
            { address: reserve.liquidityTokenProgram, role: AccountRole.READONLY },
            { address: INSTRUCTIONS_SYSVAR, role: AccountRole.READONLY },
          ],
          data: withAmount(REDEEM_RESERVE_COLLATERAL, collateral),
        },
      ];
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Jupiter Lend Earn, USDC. Its API hands back the lending program's instructions, which fliq compiles with its own
// fee payer. Rates come in basis points (276 is 2.76%). Keyless use is allowed at a low rate; a key raises it.

export const JUPITER_LEND_PROGRAM = address("jup3YeL8QhtSx1e253b2FDvsMNC87fDrgQZivbrndc9");
const JUPITER_LEND_API = "https://api.jup.ag/lend/v1/earn";

type JupiterToken = {
  address: string;
  assetAddress: string;
  totalAssets: string;
  totalSupply: string;
  supplyRate: string | number;
  rewardsRate: string | number;
};
type JupiterInstruction = {
  programId: string;
  accounts: { pubkey: string; isSigner: boolean; isWritable: boolean }[];
  data: string;
};

export function fromJupiterInstruction(raw: JupiterInstruction, owner: Address): Instruction {
  if (raw.programId !== JUPITER_LEND_PROGRAM)
    throw new SolanaError("Jupiter sent a step for another program", "invalid_address");
  return {
    programAddress: JUPITER_LEND_PROGRAM,
    accounts: raw.accounts.map((meta) => {
      if (meta.isSigner && meta.pubkey !== owner)
        throw new SolanaError("Jupiter asked for another signer", "invalid_address");
      return {
        address: address(meta.pubkey),
        role: meta.isSigner
          ? meta.isWritable
            ? AccountRole.WRITABLE_SIGNER
            : AccountRole.READONLY_SIGNER
          : meta.isWritable
            ? AccountRole.WRITABLE
            : AccountRole.READONLY,
      };
    }),
    data: new Uint8Array(Buffer.from(raw.data, "base64")),
  };
}

export function createJupiterVenue(deps: EarnDeps): EarnVenue {
  const { rpc } = deps;
  const doFetch = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (deps.jupiterApiKey) headers["x-api-key"] = deps.jupiterApiKey;
  const usdcToken = cached(RATE_TTL_MS, now, async (): Promise<JupiterToken> => {
    const response = await doFetch(`${JUPITER_LEND_API}/tokens`, { headers });
    if (!response.ok) throw new SolanaError(`Jupiter answered ${response.status}`, "rpc");
    const tokens = (await response.json()) as JupiterToken[];
    const token = tokens.find((item) => item.assetAddress === USDC_MINT);
    if (!token) throw new SolanaError("Jupiter Lend lists no USDC pool", "rpc");
    return token;
  });
  const post = async (path: string, body: Record<string, string>) => {
    const response = await doFetch(`${JUPITER_LEND_API}/${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new SolanaError(`Jupiter answered ${response.status}`, "rpc");
    const reply = (await response.json()) as { instructions?: JupiterInstruction[] };
    if (!reply.instructions?.length) throw new SolanaError("Jupiter sent no steps", "rpc");
    return reply.instructions;
  };

  return {
    id: "jupiter",
    name: "Jupiter Lend",
    async rate() {
      const token = await usdcToken();
      const supply = Number(token.supplyRate) / 10_000;
      const rewards = Number(token.rewardsRate) / 10_000;
      return { supply, rewards, total: supply + rewards };
    },
    receiptMint: async () => address((await usdcToken()).address),
    async position(owner) {
      const token = await usdcToken();
      const shares = await tokenBalance(rpc, address(owner), address(token.address));
      const supply = BigInt(token.totalSupply);
      return supply === 0n ? 0n : (shares * BigInt(token.totalAssets)) / supply;
    },
    async instructions(direction, owner, units) {
      const token = await usdcToken();
      if (direction === "in") {
        if (units === "all") throw new SolanaError("Say how much to put in", "invalid_amount");
        const raw = await post("deposit-instructions", {
          asset: USDC_MINT,
          signer: owner,
          amount: units.toString(),
        });
        return raw.map((item) => fromJupiterInstruction(item, owner));
      }
      // Everything out redeems every share, so no dust is left behind.
      const raw =
        units === "all"
          ? await post("redeem-instructions", {
              asset: USDC_MINT,
              signer: owner,
              shares: (await tokenBalance(rpc, owner, address(token.address))).toString(),
            })
          : await post("withdraw-instructions", {
              asset: USDC_MINT,
              signer: owner,
              amount: units.toString(),
            });
      return raw.map((item) => fromJupiterInstruction(item, owner));
    },
  };
}

function withAmount(discriminator: number[], amount: bigint): Uint8Array {
  const data = new Uint8Array(16);
  data.set(discriminator, 0);
  new DataView(data.buffer).setBigUint64(8, amount, true);
  return data;
}

function addressAt(data: Uint8Array, at: number): Address {
  return getAddressDecoder().decode(data.subarray(at, at + 32));
}

function min(a: bigint, b: bigint): bigint {
  return a < b ? a : b;
}
