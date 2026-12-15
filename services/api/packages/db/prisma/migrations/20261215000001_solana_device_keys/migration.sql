CREATE TABLE "core"."solana_device_keys" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "public_key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'pending',
    "pending_body" TEXT,
    "api_key_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "solana_device_keys_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "solana_device_keys_user_id_public_key_key" ON "core"."solana_device_keys"("user_id", "public_key");
