-- CreateEnum
CREATE TYPE "ReelStatus" AS ENUM ('ACTIVE', 'ARCHIVED');

-- AlterTable
ALTER TABLE "reels" ADD COLUMN     "status" "ReelStatus" NOT NULL DEFAULT 'ACTIVE';

-- CreateIndex
CREATE INDEX "reels_status_idx" ON "reels"("status");

-- IMPORTANT:
-- Only one active subscription per business.
-- Prisma does not support partial indexes, поэтому индекс добавлен вручную.

CREATE UNIQUE INDEX billing_subscriptions_business_active_unique
ON billing_subscriptions ("businessId")
WHERE status IN ('ACTIVE','TRIALING','PAST_DUE');
