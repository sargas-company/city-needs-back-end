-- AlterEnum
-- Push to the owner when an admin approves their business verification.
ALTER TYPE "NotificationType" ADD VALUE 'BUSINESS_VERIFICATION_APPROVED';

-- AlterTable
-- The category an owner asked to move to with a verification request. An owner cannot move into
-- a category that requires verification without an approved one, so the move is stored on the
-- request and applied when an admin approves it. NULL for a plain verification.
ALTER TABLE "business_verifications" ADD COLUMN     "requestedAdditionalCategoryIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "requestedCategoryId" TEXT;

-- AddForeignKey
ALTER TABLE "business_verifications" ADD CONSTRAINT "business_verifications_requestedCategoryId_fkey" FOREIGN KEY ("requestedCategoryId") REFERENCES "categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;
