-- CreateEnum
CREATE TYPE "NeedNoMatchReason" AS ENUM ('NO_BUSINESS_IN_CATEGORY', 'NO_ACTIVE_BUSINESS', 'OUT_OF_RADIUS', 'NO_LOCATION');

-- AlterTable
ALTER TABLE "needs" ADD COLUMN     "noMatchReason" "NeedNoMatchReason",
ADD COLUMN     "matchRadiusKm" DOUBLE PRECISION;

-- CreateIndex
CREATE INDEX "needs_noMatchReason_createdAt_idx" ON "needs"("noMatchReason", "createdAt");
