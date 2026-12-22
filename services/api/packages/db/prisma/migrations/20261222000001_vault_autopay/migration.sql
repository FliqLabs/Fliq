-- The vault autopay shares this table with the hand-run migration: one row per user, whichever pays first.
ALTER TABLE "core"."vault_migration_payments"
    ADD COLUMN "status" TEXT NOT NULL DEFAULT 'paid',
    ADD COLUMN "claim" TEXT,
    ADD COLUMN "memo" TEXT,
    ADD COLUMN "wire" TEXT,
    ADD COLUMN "last_valid_block_height" BIGINT,
    ADD COLUMN "error" TEXT,
    ADD COLUMN "held_until" TIMESTAMPTZ(6),
    ADD COLUMN "paid_at" TIMESTAMPTZ(6),
    ADD COLUMN "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Rows the hand run wrote: with a signature they were paid; without one a payment may have gone out, so a person checks.
UPDATE "core"."vault_migration_payments" SET "paid_at" = "created_at" WHERE "signature" IS NOT NULL;
UPDATE "core"."vault_migration_payments" SET "status" = 'check' WHERE "signature" IS NULL;
ALTER TABLE "core"."vault_migration_payments" ALTER COLUMN "status" SET DEFAULT 'check';

-- The two holders paid by the hand run of plan 427aebfb on 22 Dec 2026 (LOG.md). Their rows should already exist with
-- these signatures; this makes sure of it, so neither can ever be paid again. A signature already stored is kept.
INSERT INTO "core"."vault_migration_payments" ("user_id", "address", "units", "plan_hash", "signature", "status", "paid_at")
SELECT u."id", w."address", v."units", 'hand run 427aebfb', v."signature", 'paid', CURRENT_TIMESTAMP
FROM (VALUES
    ('olien.fliqaccount.near', 9569::BIGINT, '3v59YztavjU5VjtEjWWpkmpsKUZ1Ec2TmbU5FFE3i3fjE6M2fKtc8ZbrZZvBH3gUwFybWgWGP7kMNMVNzyQjyZnK'),
    ('dapper.fliqaccount.near', 255045::BIGINT, 'XUXWK9mwoMiLjNs1SqisMKpZvc4a66tUuCEstCgbUpT1PhyLNHtECwNXuXUjCvnRH83CwQTTCXL6EYDmnxW4KtE')
) AS v("near_account", "units", "signature")
JOIN "auth"."users" u ON u."near_account" = v."near_account"
JOIN "core"."solana_wallets" w ON w."user_id" = u."id"
ON CONFLICT ("user_id") DO UPDATE SET
    "signature" = COALESCE("vault_migration_payments"."signature", EXCLUDED."signature"),
    "status" = 'paid',
    "paid_at" = COALESCE("vault_migration_payments"."paid_at", EXCLUDED."paid_at");

CREATE INDEX "vault_migration_payments_status_idx" ON "core"."vault_migration_payments"("status");
