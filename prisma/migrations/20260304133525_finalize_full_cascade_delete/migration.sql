/*
  Warnings:

  - You are about to drop the column `addressId` on the `businesses` table. All the data in the column will be lost.
  - You are about to drop the column `addressId` on the `users` table. All the data in the column will be lost.
  - You are about to drop the column `avatar` on the `users` table. All the data in the column will be lost.
  - A unique constraint covering the columns `[userId]` on the table `addresses` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[businessId]` on the table `addresses` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[userId]` on the table `files` will be added. If there are existing duplicate values, this will fail.

*/
-- DropForeignKey
ALTER TABLE "billing_invoices" DROP CONSTRAINT "billing_invoices_subscriptionId_fkey";

-- DropForeignKey
ALTER TABLE "booking_services" DROP CONSTRAINT "booking_services_serviceId_fkey";

-- DropForeignKey
ALTER TABLE "business_verifications" DROP CONSTRAINT "business_verifications_verificationFileId_fkey";

-- DropForeignKey
ALTER TABLE "business_videos" DROP CONSTRAINT "business_videos_videoFileId_fkey";

-- DropForeignKey
ALTER TABLE "businesses" DROP CONSTRAINT "businesses_addressId_fkey";

-- DropForeignKey
ALTER TABLE "businesses" DROP CONSTRAINT "businesses_ownerUserId_fkey";

-- DropForeignKey
ALTER TABLE "reels" DROP CONSTRAINT "reels_videoFileId_fkey";

-- DropForeignKey
ALTER TABLE "users" DROP CONSTRAINT "users_addressId_fkey";

-- DropForeignKey
ALTER TABLE "users" DROP CONSTRAINT "users_avatar_fkey";

-- DropIndex
DROP INDEX "businesses_addressId_key";

-- DropIndex
DROP INDEX "users_addressId_key";

-- DropIndex
DROP INDEX "users_avatar_key";

-- AlterTable
ALTER TABLE "addresses" ADD COLUMN     "businessId" TEXT,
ADD COLUMN     "userId" TEXT;

-- AlterTable
ALTER TABLE "files" ADD COLUMN     "userId" TEXT;

-- Migrate data: copy FK references from parent to child BEFORE dropping old columns
UPDATE "addresses" a SET "businessId" = b."id"
FROM "businesses" b WHERE b."addressId" = a."id";

UPDATE "addresses" a SET "userId" = u."id"
FROM "users" u WHERE u."addressId" = a."id";

UPDATE "files" f SET "userId" = u."id"
FROM "users" u WHERE u."avatar" = f."id";

-- Now safe to drop old columns
-- AlterTable
ALTER TABLE "businesses" DROP COLUMN "addressId";

-- AlterTable
ALTER TABLE "users" DROP COLUMN "addressId",
DROP COLUMN "avatar";

-- CreateIndex
CREATE UNIQUE INDEX "addresses_userId_key" ON "addresses"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "addresses_businessId_key" ON "addresses"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "files_userId_key" ON "files"("userId");

-- AddForeignKey
ALTER TABLE "businesses" ADD CONSTRAINT "businesses_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_services" ADD CONSTRAINT "booking_services_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "business_services"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_verifications" ADD CONSTRAINT "business_verifications_verificationFileId_fkey" FOREIGN KEY ("verificationFileId") REFERENCES "files"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "addresses" ADD CONSTRAINT "addresses_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "addresses" ADD CONSTRAINT "addresses_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "files" ADD CONSTRAINT "files_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_invoices" ADD CONSTRAINT "billing_invoices_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "billing_subscriptions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reels" ADD CONSTRAINT "reels_videoFileId_fkey" FOREIGN KEY ("videoFileId") REFERENCES "files"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_videos" ADD CONSTRAINT "business_videos_videoFileId_fkey" FOREIGN KEY ("videoFileId") REFERENCES "files"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Change Business.logo onDelete from NoAction to SetNull
ALTER TABLE "businesses" DROP CONSTRAINT "businesses_logo_fkey";
ALTER TABLE "businesses" ADD CONSTRAINT "businesses_logo_fkey" FOREIGN KEY ("logo") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;
