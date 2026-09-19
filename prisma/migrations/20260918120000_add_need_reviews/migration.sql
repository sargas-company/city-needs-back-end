-- Reviews can now come from a completed need as well as from a completed booking.

-- AlterTable
ALTER TABLE "reviews" ADD COLUMN     "needId" TEXT,
ADD COLUMN     "offerId" TEXT,
ALTER COLUMN "bookingId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "needs" ADD COLUMN     "reviewDismissedAt" TIMESTAMP(3),
ADD COLUMN     "reviewPromptCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "reviewPromptLastSentAt" TIMESTAMP(3);

-- CreateIndex
CREATE UNIQUE INDEX "reviews_needId_key" ON "reviews"("needId");

-- CreateIndex
CREATE INDEX "needs_status_reviewPromptLastSentAt_idx" ON "needs"("status", "reviewPromptLastSentAt");

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_needId_fkey" FOREIGN KEY ("needId") REFERENCES "needs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "offers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A review has exactly one source. Not expressible in schema.prisma, so it lives only here.
-- Every existing row has a bookingId and no needId, so no backfill is needed.
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_single_source"
  CHECK (("bookingId" IS NULL) <> ("needId" IS NULL));

-- Needs completed before this feature existed get no popup and no reminders.
-- Reviewing from the need details stays possible — canReview does not look at reviewDismissedAt.
UPDATE "needs" SET "reviewDismissedAt" = NOW() WHERE "status" = 'COMPLETED';
