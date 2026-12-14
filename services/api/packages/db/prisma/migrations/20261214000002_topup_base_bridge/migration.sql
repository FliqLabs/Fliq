-- AlterTable
ALTER TABLE "core"."solana_top_ups" ADD COLUMN     "hop_units" BIGINT,
ADD COLUMN     "bridge_started_at" TIMESTAMPTZ(6),
ADD COLUMN     "bridge_hop" TEXT,
ADD COLUMN     "bridge_nonce" INTEGER,
ADD COLUMN     "bridge_tx_hash" TEXT,
ADD COLUMN     "bridge_raw_tx" TEXT,
ADD COLUMN     "bridge_max_fee_units" BIGINT,
ADD COLUMN     "bridge_signed_at" TIMESTAMPTZ(6),
ADD COLUMN     "bridge_burned_at" TIMESTAMPTZ(6),
ADD COLUMN     "bridge_error" TEXT,
ADD COLUMN     "mint_signature" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "solana_top_ups_bridge_tx_hash_key" ON "core"."solana_top_ups"("bridge_tx_hash");

-- CreateIndex
CREATE UNIQUE INDEX "solana_top_ups_bridge_hop_bridge_nonce_key" ON "core"."solana_top_ups"("bridge_hop", "bridge_nonce");
