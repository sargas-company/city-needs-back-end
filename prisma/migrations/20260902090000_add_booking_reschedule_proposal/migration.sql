-- AlterEnum
-- New status between PENDING and CONFIRMED: the business proposed another time and
-- the booking waits for the customer. Declining returns the booking to PENDING.
ALTER TYPE "BookingStatus" ADD VALUE 'RESCHEDULE_PROPOSED' AFTER 'PENDING';

-- AlterTable
-- The proposed slot is kept apart from startAt/endAt on purpose: the original time
-- stays intact so a declined proposal has something to fall back to. All four columns
-- are NULL unless the booking is in RESCHEDULE_PROPOSED.
ALTER TABLE "bookings" ADD COLUMN     "proposedStartAt" TIMESTAMP(3),
ADD COLUMN     "proposedEndAt" TIMESTAMP(3),
ADD COLUMN     "proposedAt" TIMESTAMP(3),
ADD COLUMN     "proposedByUserId" TEXT;

-- CreateIndex
CREATE INDEX "bookings_proposedByUserId_idx" ON "bookings"("proposedByUserId");

-- AddForeignKey
-- SET NULL, not CASCADE: losing the account of whoever proposed the time must not
-- delete the booking itself.
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_proposedByUserId_fkey" FOREIGN KEY ("proposedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
