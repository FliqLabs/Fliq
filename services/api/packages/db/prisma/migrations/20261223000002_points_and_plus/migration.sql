ALTER TABLE "core"."solana_sends" ADD COLUMN "fee_units" BIGINT NOT NULL DEFAULT 0;

CREATE TABLE "core"."points" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "points" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "points_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "points_kind_ref_key" ON "core"."points"("kind", "ref");
CREATE INDEX "points_user_id_created_at_idx" ON "core"."points"("user_id", "created_at");

CREATE TABLE "core"."plans" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'plus',
    "send_id" TEXT NOT NULL,
    "price_units" BIGINT NOT NULL,
    "covered_sends" INTEGER NOT NULL,
    "days" INTEGER NOT NULL,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "plans_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "plans_send_id_key" ON "core"."plans"("send_id");
CREATE INDEX "plans_user_id_ends_at_idx" ON "core"."plans"("user_id", "ends_at");
