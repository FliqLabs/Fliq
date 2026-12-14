import { BASE_DOMAIN, FAST_FINALITY, SOLANA_DOMAIN, STANDARD_FINALITY, type CctpFee } from "./cctp";

export const IRIS_URL = "https://iris-api.circle.com";
const TIMEOUT_MS = 10_000;

export class IrisError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IrisError";
  }
}

export type BridgeFees = { fast: CctpFee; standard: CctpFee };

// forwardState is PENDING until Circle has minted on the destination, then COMPLETE.
export type ForwardStatus = { forwardState: string | null; mintTx: string | null };

export interface Iris {
  fees(): Promise<BridgeFees>;
  // Whole dollars left in Circle's Fast Transfer allowance.
  fastAllowance(): Promise<bigint>;
  forward(burnTxHash: string): Promise<ForwardStatus | null>;
}

export function createIris(options: { baseUrl?: string; fetch?: typeof fetch } = {}): Iris {
  const baseUrl = options.baseUrl ?? IRIS_URL;
  const doFetch = options.fetch ?? fetch;

  async function get(path: string): Promise<unknown> {
    let response: Response;
    try {
      response = await doFetch(`${baseUrl}${path}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (error) {
      throw new IrisError(`Circle Iris unreachable: ${(error as Error).message}`);
    }
    if (response.status === 404) return null;
    if (!response.ok)
      throw new IrisError(`Circle Iris answered ${response.status} for ${path.split("?")[0]}`);
    return response.json();
  }

  function feeAt(entries: unknown, finality: number): CctpFee {
    const entry = Array.isArray(entries)
      ? (entries as Record<string, unknown>[]).find((item) => item.finalityThreshold === finality)
      : undefined;
    const forward = entry?.forwardFee as Record<string, unknown> | undefined;
    const high = forward?.high;
    if (typeof entry?.minimumFee !== "number" || typeof high !== "number" || !Number.isInteger(high))
      throw new IrisError(`Circle Iris gave no fee for finality ${finality}`);
    return { finality, minimumFeeBps: entry.minimumFee, forwardFeeHigh: BigInt(high) };
  }

  return {
    async fees() {
      const entries = await get(`/v2/burn/USDC/fees/${BASE_DOMAIN}/${SOLANA_DOMAIN}?forward=true`);
      return { fast: feeAt(entries, FAST_FINALITY), standard: feeAt(entries, STANDARD_FINALITY) };
    },

    async fastAllowance() {
      const body = (await get("/v2/fastBurn/USDC/allowance")) as { allowance?: unknown } | null;
      if (typeof body?.allowance !== "number")
        throw new IrisError("Circle Iris gave no Fast Transfer allowance");
      return BigInt(Math.floor(body.allowance));
    },

    async forward(burnTxHash) {
      const body = (await get(`/v2/messages/${BASE_DOMAIN}?transactionHash=${burnTxHash}`)) as {
        messages?: Record<string, unknown>[];
      } | null;
      const message = body?.messages?.[0];
      if (!message) return null;
      const text = (key: string) => (typeof message[key] === "string" ? (message[key] as string) : null);
      return {
        forwardState: text("forwardState"),
        mintTx: text("destinationMintTxHash") ?? text("forwardTxHash"),
      };
    },
  };
}
