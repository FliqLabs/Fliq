import { describe, expect, it } from "vitest";
import { USDC_MINT, createWalletService, walletConfigFrom } from "./index";
import type { TurnkeyClient } from "./turnkey";

const env = {
  TURNKEY_ORGANIZATION_ID: "org",
  TURNKEY_API_PUBLIC_KEY: "pub",
  TURNKEY_API_PRIVATE_KEY: "priv",
  SOLANA_RPC_URL: "https://rpc.example",
};

describe("wallet config", () => {
  it("reads nothing while FLIQ_SOLANA_WALLETS is off", () => {
    expect(walletConfigFrom({}, false)).toBeNull();
  });

  it("names every missing setting, and never their values, once the flag is on", () => {
    expect(() => walletConfigFrom({ TURNKEY_API_PRIVATE_KEY: "secret-value" }, true)).toThrow(
      /TURNKEY_ORGANIZATION_ID, TURNKEY_API_PUBLIC_KEY, SOLANA_RPC_URL/,
    );
    expect(() => walletConfigFrom({ TURNKEY_API_PRIVATE_KEY: "secret-value" }, true)).not.toThrow(
      /secret-value/,
    );
  });

  it("reads all four once the flag is on, and the fee payer key only when it is set", () => {
    expect(walletConfigFrom(env, true)).toEqual({
      organizationId: "org",
      apiPublicKey: "pub",
      apiPrivateKey: "priv",
      solanaRpcUrl: "https://rpc.example",
      solanaFallbackRpcUrl: "https://api.mainnet-beta.solana.com",
      feePayerKey: null,
    });
    expect(walletConfigFrom({ ...env, FLIQ_SOLANA_FEE_PAYER_KEY: " [1] " }, true)?.feePayerKey).toBe("[1]");
    expect(
      walletConfigFrom({ ...env, SOLANA_FALLBACK_RPC_URL: " https://second.example " }, true)
        ?.solanaFallbackRpcUrl,
    ).toBe("https://second.example");
  });
});

describe("wallet service", () => {
  const wallet = { subOrganizationId: "sub", walletId: "w", address: "addr" };

  it("relays a send only within the wallet's own sub-organisation", async () => {
    const seen: string[] = [];
    const turnkey = {
      relaySolSend: async (_: unknown, subOrganizationId: string) => {
        seen.push(subOrganizationId);
        return { sendTransactionStatusId: "st" };
      },
    } as unknown as TurnkeyClient;
    const service = createWalletService(walletConfigFrom(env, true)!, {
      turnkey,
      rpc: { call: async () => null },
    });
    await service.sendSponsored(wallet, { body: "{}", stamp: { header: "X-Stamp-WebAuthn", value: "s" } });
    expect(seen).toEqual(["sub"]);
  });

  it("builds the agent's policy for one USDC TransferChecked under the cap, signed only by that agent", () => {
    const service = createWalletService(walletConfigFrom(env, true)!, {
      turnkey: {} as TurnkeyClient,
      rpc: { call: async () => null },
      now: () => 1_000,
    });
    const body = JSON.parse(service.agentPolicyBody(wallet, "agent-user", 25_000_000n));
    expect(body).toMatchObject({
      type: "ACTIVITY_TYPE_CREATE_POLICY_V3",
      organizationId: "sub",
      timestampMs: "1000",
      parameters: { effect: "EFFECT_ALLOW", consensus: "approvers.any(user, user.id == 'agent-user')" },
    });
    expect(body.parameters.condition).toContain("solana.tx.spl_transfers.count() == 1");
    expect(body.parameters.condition).toContain(`t.owner == '${wallet.address}'`);
    expect(body.parameters.condition).toContain(`t.token_mint == '${USDC_MINT}'`);
    expect(body.parameters.condition).toContain("t.amount <= 25000000");
  });

  it("refuses fee payer work when no fee payer key is set", async () => {
    const service = createWalletService(walletConfigFrom(env, true)!, {
      turnkey: {} as TurnkeyClient,
      rpc: { call: async () => null },
    });
    expect(await service.feePayerAddress()).toBeNull();
    await expect(service.openUsdcAccount(wallet)).rejects.toThrow(/FLIQ_SOLANA_FEE_PAYER_KEY/);
  });
});
