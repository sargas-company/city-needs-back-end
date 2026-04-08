-- CreateEnum
CREATE TYPE "NeedUrgency" AS ENUM ('LOW', 'MEDIUM', 'HIGH');

-- CreateEnum
CREATE TYPE "NeedStatus" AS ENUM ('OPEN', 'CLOSED', 'CANCELLED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "OfferStatus" AS ENUM ('ACTIVE', 'ACCEPTED', 'REJECTED', 'CANCELLED', 'EXPIRED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationType" ADD VALUE 'NEED_CREATED_NEARBY';
ALTER TYPE "NotificationType" ADD VALUE 'OFFER_CREATED';
ALTER TYPE "NotificationType" ADD VALUE 'OFFER_ACCEPTED';

-- AlterTable
ALTER TABLE "businesses" ADD COLUMN     "acceptedOffersCount" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "needs" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "price" INTEGER,
    "urgency" "NeedUrgency",
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "status" "NeedStatus" NOT NULL DEFAULT 'OPEN',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "selectedOfferId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "needs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "offers" (
    "id" TEXT NOT NULL,
    "needId" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "price" INTEGER NOT NULL,
    "message" TEXT,
    "status" "OfferStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "offers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "needs_selectedOfferId_key" ON "needs"("selectedOfferId");

-- CreateIndex
CREATE INDEX "needs_status_createdAt_idx" ON "needs"("status", "createdAt");

-- CreateIndex
CREATE INDEX "needs_status_expiresAt_idx" ON "needs"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "needs_userId_idx" ON "needs"("userId");

-- CreateIndex
CREATE INDEX "needs_userId_createdAt_idx" ON "needs"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "needs_categoryId_status_idx" ON "needs"("categoryId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "needs_createdAt_id_key" ON "needs"("createdAt", "id");

-- CreateIndex
CREATE INDEX "offers_needId_status_idx" ON "offers"("needId", "status");

-- CreateIndex
CREATE INDEX "offers_businessId_idx" ON "offers"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "offers_createdAt_id_key" ON "offers"("createdAt", "id");

-- AddForeignKey
ALTER TABLE "needs" ADD CONSTRAINT "needs_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "needs" ADD CONSTRAINT "needs_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "needs" ADD CONSTRAINT "needs_selectedOfferId_fkey" FOREIGN KEY ("selectedOfferId") REFERENCES "offers"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "offers" ADD CONSTRAINT "offers_needId_fkey" FOREIGN KEY ("needId") REFERENCES "needs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offers" ADD CONSTRAINT "offers_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Enforce max 1 ACCEPTED offer per Need at DB level (guards against race conditions)
CREATE UNIQUE INDEX "offers_one_accepted_per_need_idx" ON "offers" ("needId") WHERE (status = 'ACCEPTED');

-- Enforce max 1 ACTIVE offer per (needId, businessId) — prevents duplicate submissions
CREATE UNIQUE INDEX "offers_one_active_per_business_need_idx" ON "offers" ("needId", "businessId") WHERE (status = 'ACTIVE');