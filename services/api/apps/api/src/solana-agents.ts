import type { AgentSolanaSigner } from "@prisma/client";
import { decrypt, encrypt } from "../../../packages/db/src/crypto.js";
import {
  USDC_DECIMALS,
  generateAgentKey,
  type ApiKey,
  type WalletService,
} from "../../../packages/wallet/index.js";
import type { Config } from "./config.js";
import type { Db, Unit } from "./db.js";
import { parseUnits } from "./deposits.js";
import { conflict, invalidRequest, notFound } from "./errors.js";
import { call, toWallet } from "./solana-wallet.js";

// Each step is a Turnkey request the owner's passkey stamps; fliq relays it and moves to the next. The parent
// organisation cannot add a user or policy to a sub-organisation by itself (docs/adr/0002).
export function createAgentSigners(deps: { config: Config; wallets: WalletService }) {
  const { config, wallets } = deps;

  async function owned(tx: Db, userId: string, agentId: string) {
    const agent = await tx.agent.findFirst({ where: { id: agentId, userId } });
    if (!agent) throw notFound("No such agent.");
    const wallet = await tx.solanaWallet.findUnique({ where: { userId } });
    if (!wallet) throw notFound("This account has no wallet yet.");
    return { agent, wallet };
  }

  async function approval(tx: Db, userId: string, signer: AgentSolanaSigner) {
    const credentials = await tx.passkeyCredential.findMany({
      where: { userId },
      select: { credentialId: true },
    });
    return {
      agent_id: signer.agentId,
      state: signer.state,
      approval: signer.pendingBody
        ? {
            body: signer.pendingBody,
            rp_id: config.rpId,
            credential_ids: credentials.map((item) => item.credentialId),
          }
        : null,
    };
  }

  return {
    async start(unit: Unit, userId: string, agentId: string, perPaymentUsd: string) {
      const capUnits = typeof perPaymentUsd === "string" ? parseUnits(perPaymentUsd, USDC_DECIMALS) : null;
      if (capUnits === null || capUnits <= 0n)
        throw invalidRequest('per_payment_usd must be an amount such as "25.00".');
      return unit(async (tx) => {
        const { agent, wallet } = await owned(tx, userId, agentId);
        if (agent.revokedAt) throw conflict("This agent was revoked.");
        const existing = await tx.agentSolanaSigner.findUnique({ where: { agentId } });
        if (existing && existing.state !== "revoked") return approval(tx, userId, existing);
        const key = generateAgentKey();
        const data = {
          userId,
          publicKey: key.publicKey,
          privateKeyCipher: encrypt(key.privateKey, config.dataKey),
          capUnits,
          turnkeyUserId: null,
          policyId: null,
          state: "user_pending",
          pendingBody: wallets.agentUserBody(
            toWallet(wallet),
            `fliq agent ${agent.name}`.slice(0, 64),
            key.publicKey,
          ),
        };
        const signer = await tx.agentSolanaSigner.upsert({
          where: { agentId },
          create: { agentId, ...data },
          update: data,
        });
        return approval(tx, userId, signer);
      });
    },

    async approve(unit: Unit, userId: string, agentId: string, stamp: string) {
      if (typeof stamp !== "string" || !stamp) throw invalidRequest("stamp is required.");
      const { signer, wallet } = await unit(async (tx) => {
        const { wallet } = await owned(tx, userId, agentId);
        const signer = await tx.agentSolanaSigner.findUnique({ where: { agentId } });
        if (!signer) throw notFound("This agent has no wallet signer.");
        return { signer, wallet };
      });
      if (!signer.pendingBody) return unit((tx) => approval(tx, userId, signer));
      const result = await call(() =>
        wallets.relayOwnerActivity(toWallet(wallet), {
          body: signer.pendingBody as string,
          stamp: { header: "X-Stamp-WebAuthn", value: stamp },
        }),
      );
      const next =
        result.type === "ACTIVITY_TYPE_CREATE_USERS_V4"
          ? {
              turnkeyUserId: result.userId,
              state: "policy_pending",
              pendingBody: wallets.agentPolicyBody(toWallet(wallet), result.userId, signer.capUnits),
            }
          : result.type === "ACTIVITY_TYPE_CREATE_POLICY_V3"
            ? { policyId: result.policyId, state: "active", pendingBody: null }
            : { state: "revoked", pendingBody: null };
      return unit(async (tx) =>
        approval(tx, userId, await tx.agentSolanaSigner.update({ where: { agentId }, data: next })),
      );
    },

    async revoke(unit: Unit, userId: string, agentId: string) {
      return unit(async (tx) => {
        const { wallet } = await owned(tx, userId, agentId);
        const signer = await tx.agentSolanaSigner.findUnique({ where: { agentId } });
        if (!signer) throw notFound("This agent has no wallet signer.");
        if (signer.state === "revoked") return approval(tx, userId, signer);
        // Nothing exists on Turnkey until the owner approved the agent user, so there is nothing to delete.
        const data = signer.turnkeyUserId
          ? {
              state: "revoke_pending",
              pendingBody: wallets.revokeAgentBody(toWallet(wallet), signer.turnkeyUserId),
            }
          : { state: "revoked", pendingBody: null };
        return approval(tx, userId, await tx.agentSolanaSigner.update({ where: { agentId }, data }));
      });
    },

    // The agent's own API key, unsealed only for an active signer, to stamp its sends.
    async keyFor(tx: Db, agentId: string): Promise<{ key: ApiKey; capUnits: bigint } | null> {
      const signer = await tx.agentSolanaSigner.findUnique({ where: { agentId } });
      if (signer?.state !== "active") return null;
      return {
        key: { publicKey: signer.publicKey, privateKey: decrypt(signer.privateKeyCipher, config.dataKey) },
        capUnits: signer.capUnits,
      };
    },
  };
}

export type AgentSigners = ReturnType<typeof createAgentSigners>;
