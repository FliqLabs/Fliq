CREATE TABLE "core"."solana_wallets" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "sub_organization_id" TEXT NOT NULL,
    "wallet_id" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "usdc_account_ready" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "solana_wallets_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "solana_wallets_user_id_key" ON "core"."solana_wallets"("user_id");
CREATE UNIQUE INDEX "solana_wallets_sub_organization_id_key" ON "core"."solana_wallets"("sub_organization_id");
CREATE UNIQUE INDEX "solana_wallets_address_key" ON "core"."solana_wallets"("address");

CREATE TABLE "core"."solana_sends" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "to_address" TEXT NOT NULL,
    "units" BIGINT NOT NULL,
    "memo" TEXT,
    "activity_body" TEXT NOT NULL,
    "last_valid_block_height" BIGINT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'prepared',
    "turnkey_status_id" TEXT,
    "signature" TEXT,
    "error" TEXT,
    "cash_out_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "submitted_at" TIMESTAMPTZ(6),

    CONSTRAINT "solana_sends_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "solana_sends_cash_out_id_key" ON "core"."solana_sends"("cash_out_id");
CREATE INDEX "solana_sends_user_id_created_at_idx" ON "core"."solana_sends"("user_id", "created_at");
CREATE INDEX "solana_sends_state_created_at_idx" ON "core"."solana_sends"("state", "created_at");

CREATE TABLE "core"."solana_cash_outs" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "recipient_id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "provider_order_id" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "amount_units" BIGINT NOT NULL,
    "amount_out_minor" BIGINT NOT NULL,
    "rate" TEXT NOT NULL,
    "receive_address" TEXT NOT NULL,
    "transfer_units" BIGINT NOT NULL,
    "memo" TEXT,
    "valid_until" TIMESTAMPTZ(6) NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'created',
    "fiat_reference" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "solana_cash_outs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "solana_cash_outs_provider_order_id_key" ON "core"."solana_cash_outs"("provider_order_id");
CREATE INDEX "solana_cash_outs_user_id_created_at_idx" ON "core"."solana_cash_outs"("user_id", "created_at");
