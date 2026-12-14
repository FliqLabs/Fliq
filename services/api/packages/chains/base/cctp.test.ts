import { decodeFunctionData, toFunctionSelector } from "viem";
import { describe, expect, it } from "vitest";
import {
  BASE_USDC,
  burnCalldata,
  FAST_FINALITY,
  FORWARD_HOOK_DATA,
  maxBridgeFee,
  solanaRecipientBytes32,
  TOKEN_MESSENGER_ABI,
} from "./cctp";
import { createIris } from "./iris";

const SOLANA_USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

describe("CCTP encoding for a Base to Solana burn", () => {
  it("uses Circle's static forwarding hook", () => {
    // developers.circle.com/cctp/concepts/forwarding-service, "Version 0".
    expect(FORWARD_HOOK_DATA).toBe("0x636374702d666f72776172640000000000000000000000000000000000000000");
  });

  it("writes a Solana token account as the 32 bytes Circle expects", () => {
    // The Solana USDC mint as bytes32, as it appears in Circle's get-messages example for destination domain 5.
    expect(solanaRecipientBytes32(SOLANA_USDC_MINT)).toBe(
      "0xc6fa7af3bedbad3a3d65f36aabc97431b1bbe4c2d2f6e0e47ca60203452f5d61",
    );
    expect(() => solanaRecipientBytes32("abc")).toThrow();
  });

  it("calls depositForBurnWithHook towards domain 5 with any destination caller", () => {
    const data = burnCalldata({
      amount: 10_085_000n,
      tokenAccount: SOLANA_USDC_MINT,
      maxFee: 86_157n,
      finality: FAST_FINALITY,
    });
    // Present in the live Base TokenMessengerV2 implementation bytecode, checked 14 Dec 2026.
    expect(data.slice(0, 10)).toBe("0x779b432d");
    expect(toFunctionSelector(TOKEN_MESSENGER_ABI[0])).toBe("0x779b432d");
    const { args } = decodeFunctionData({ abi: TOKEN_MESSENGER_ABI, data });
    expect(args).toEqual([
      10_085_000n,
      5,
      "0xc6fa7af3bedbad3a3d65f36aabc97431b1bbe4c2d2f6e0e47ca60203452f5d61",
      BASE_USDC,
      `0x${"00".repeat(32)}`,
      86_157n,
      1000,
      FORWARD_HOOK_DATA,
    ]);
  });

  it("caps the fee at the buffered protocol fee plus the high forwarding estimate", () => {
    // Circle's how-to: 10 USDC at 1.3 bps is a 0.0013 USDC protocol fee.
    expect(maxBridgeFee(10_000_000n, { finality: 1000, minimumFeeBps: 1.3, forwardFeeHigh: 59_052n })).toBe(
      1_560n + 59_052n,
    );
    expect(maxBridgeFee(10_000_000n, { finality: 2000, minimumFeeBps: 0, forwardFeeHigh: 59_052n })).toBe(
      59_052n,
    );
    expect(maxBridgeFee(1n, { finality: 1000, minimumFeeBps: 1.3, forwardFeeHigh: 0n }), "rounds up").toBe(
      2n,
    );
  });
});

describe("Circle Iris", () => {
  function irisAnswering(routes: Record<string, { status: number; body?: unknown }>) {
    const asked: string[] = [];
    const iris = createIris({
      baseUrl: "https://iris.test",
      fetch: async (url) => {
        const path = String(url).replace("https://iris.test", "");
        asked.push(path);
        const route = routes[path] ?? { status: 404 };
        return new Response(JSON.stringify(route.body ?? {}), { status: route.status });
      },
    });
    return { iris, asked };
  }

  it("reads Fast and Standard fees with forwarding, as Iris answered on 14 Dec 2026", async () => {
    const { iris } = irisAnswering({
      "/v2/burn/USDC/fees/6/5?forward=true": {
        status: 200,
        body: [
          { finalityThreshold: 1000, minimumFee: 1.3, forwardFee: { low: 70897, med: 71670, high: 84596 } },
          { finalityThreshold: 2000, minimumFee: 0, forwardFee: { low: 70897, med: 71670, high: 84596 } },
        ],
      },
    });
    expect(await iris.fees()).toEqual({
      fast: { finality: 1000, minimumFeeBps: 1.3, forwardFeeHigh: 84_596n },
      standard: { finality: 2000, minimumFeeBps: 0, forwardFeeHigh: 84_596n },
    });
  });

  it("refuses fees without a forwarding fee", async () => {
    const { iris } = irisAnswering({
      "/v2/burn/USDC/fees/6/5?forward=true": {
        status: 200,
        body: [{ finalityThreshold: 1000, minimumFee: 1.3 }],
      },
    });
    await expect(iris.fees()).rejects.toThrow(/no fee/);
  });

  it("reads the Fast Transfer allowance in whole dollars", async () => {
    const { iris } = irisAnswering({
      "/v2/fastBurn/USDC/allowance": { status: 200, body: { allowance: 54635455.877773, lastUpdated: "x" } },
    });
    expect(await iris.fastAllowance()).toBe(54_635_455n);
  });

  it("follows a forward until Circle reports the destination mint", async () => {
    const hash = `0x${"ab".repeat(32)}`;
    const { iris, asked } = irisAnswering({
      [`/v2/messages/6?transactionHash=${hash}`]: {
        status: 200,
        body: {
          messages: [
            {
              status: "complete",
              forwardState: "COMPLETE",
              forwardTxHash: "fwd",
              destinationMintTxHash: "mint-sig",
            },
          ],
          sourceTxHash: hash,
        },
      },
    });
    expect(await iris.forward(hash)).toEqual({ forwardState: "COMPLETE", mintTx: "mint-sig" });
    expect(asked).toEqual([`/v2/messages/6?transactionHash=${hash}`]);
    expect(await iris.forward(`0x${"cd".repeat(32)}`), "not indexed yet").toBeNull();
  });
});
