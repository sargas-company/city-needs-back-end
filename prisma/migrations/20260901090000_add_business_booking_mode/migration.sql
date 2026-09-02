-- CreateEnum
CREATE TYPE "BookingMode" AS ENUM ('INSTANT', 'APPROVAL_REQUIRED');

-- AlterTable
-- APPROVAL_REQUIRED is the current behaviour: every booking is created PENDING and
-- confirmed by the business by hand. Existing businesses keep working unchanged.
ALTER TABLE "businesses" ADD COLUMN     "bookingMode" "BookingMode" NOT NULL DEFAULT 'APPROVAL_REQUIRED';
