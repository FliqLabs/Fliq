-- AlterTable
ALTER TABLE "core"."solana_wallets" ADD COLUMN     "usdc_account_tried" TIMESTAMPTZ(6),
ADD COLUMN     "usdc_account_tx" TEXT;

-- CreateTable
CREATE TABLE "core"."solana_wallet_claims" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "sub_organization_id" TEXT NOT NULL,
    "wallet_id" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "attached_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "solana_wallet_claims_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core"."solana_top_ups" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "provider_order_id" TEXT NOT NULL,
    "naira_minor" BIGINT NOT NULL,
    "usd_units" BIGINT NOT NULL,
    "rate" TEXT NOT NULL,
    "bank_name" TEXT NOT NULL,
    "account_number" TEXT NOT NULL,
    "account_name" TEXT NOT NULL,
    "pay_by" TIMESTAMPTZ(6) NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'created',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "solana_top_ups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core"."kyc_profiles" (
    "user_id" TEXT NOT NULL,
    "full_name_cipher" BYTEA NOT NULL,
    "birth_date_cipher" BYTEA NOT NULL,
    "id_type_cipher" BYTEA NOT NULL,
    "id_number_cipher" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "kyc_profiles_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "core"."agent_solana_signers" (
    "agent_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "public_key" TEXT NOT NULL,
    "private_key_cipher" BYTEA NOT NULL,
    "cap_units" BIGINT NOT NULL,
    "turnkey_user_id" TEXT,
    "policy_id" TEXT,
    "state" TEXT NOT NULL DEFAULT 'user_pending',
    "pending_body" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "agent_solana_signers_pkey" PRIMARY KEY ("agent_id")
);

-- CreateTable
CREATE TABLE "core"."vault_migration_payments" (
    "user_id" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "units" BIGINT NOT NULL,
    "plan_hash" TEXT NOT NULL,
    "signature" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vault_migration_payments_pkey" PRIMARY KEY ("user_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "solana_wallet_claims_sub_organization_id_key" ON "core"."solana_wallet_claims"("sub_organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "solana_wallet_claims_address_key" ON "core"."solana_wallet_claims"("address");

-- CreateIndex
CREATE INDEX "solana_wallet_claims_user_id_idx" ON "core"."solana_wallet_claims"("user_id");

-- CreateIndex
CREATE INDEX "solana_wallet_claims_attached_at_created_at_idx" ON "core"."solana_wallet_claims"("attached_at", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "solana_top_ups_provider_order_id_key" ON "core"."solana_top_ups"("provider_order_id");

-- CreateIndex
CREATE INDEX "solana_top_ups_user_id_created_at_idx" ON "core"."solana_top_ups"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "solana_top_ups_state_created_at_idx" ON "core"."solana_top_ups"("state", "created_at");

-- CreateIndex
CREATE INDEX "agent_solana_signers_user_id_idx" ON "core"."agent_solana_signers"("user_id");

-- CreateIndex
CREATE INDEX "solana_wallets_usdc_account_ready_idx" ON "core"."solana_wallets"("usdc_account_ready");

