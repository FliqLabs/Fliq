-- A bank top-up Paycrest holds for review, and the reason it gives when it sends the naira back.
ALTER TABLE "core"."solana_top_ups" ADD COLUMN "held_at" TIMESTAMPTZ(6);
ALTER TABLE "core"."solana_top_ups" ADD COLUMN "refund_reason" TEXT;
