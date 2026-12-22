CREATE TABLE "core"."referrals" (
    "user_id" TEXT NOT NULL,
    "inviter_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'joined',
    "reason" TEXT,
    "qualified_at" TIMESTAMPTZ(6),
    "qualified_by" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "referrals_pkey" PRIMARY KEY ("user_id")
);

CREATE INDEX "referrals_inviter_id_status_idx" ON "core"."referrals"("inviter_id", "status");
CREATE INDEX "referrals_status_created_at_idx" ON "core"."referrals"("status", "created_at");

CREATE TABLE "core"."referral_rewards" (
    "id" TEXT NOT NULL,
    "referral_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "units" BIGINT NOT NULL,
    "memo" TEXT NOT NULL,
    "address" TEXT,
    "status" TEXT NOT NULL DEFAULT 'due',
    "claim" TEXT,
    "signature" TEXT,
    "wire" TEXT,
    "last_valid_block_height" BIGINT,
    "error" TEXT,
    "paid_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "referral_rewards_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "referral_rewards_memo_key" ON "core"."referral_rewards"("memo");
CREATE UNIQUE INDEX "referral_rewards_referral_id_role_key" ON "core"."referral_rewards"("referral_id", "role");
CREATE INDEX "referral_rewards_user_id_created_at_idx" ON "core"."referral_rewards"("user_id", "created_at");
CREATE INDEX "referral_rewards_status_updated_at_idx" ON "core"."referral_rewards"("status", "updated_at");
