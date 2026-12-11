import { describe, expect, it } from "vitest";
import { createWalletService, walletConfigFrom } from "./index";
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

  it("reads all four once the flag is on", () => {
    expect(walletConfigFrom(env, true)).toEqual({
      organizationId: "org",
      apiPublicKey: "pub",
      apiPrivateKey: "priv",
      solanaRpcUrl: "https://rpc.example",
    });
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

  it("does not pretend to create agent signers yet", async () => {
    const service = createWalletService(walletConfigFrom(env, true)!, {
      turnkey: {} as TurnkeyClient,
      rpc: { call: async () => null },
    });
    await expect(
      service.createAgentSigner({
        wallet,
        perPaymentCapUnits: 1n,
        approval: { body: "{}", stamp: { header: "X-Stamp-WebAuthn", value: "s" } },
      }),
    ).rejects.toThrow(/not implemented/);
  });
});
