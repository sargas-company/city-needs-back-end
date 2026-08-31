-- AlterEnum
-- Rename keeps existing rows: every former CLOSED need becomes IN_PROGRESS.
ALTER TYPE "NeedStatus" RENAME VALUE 'CLOSED' TO 'IN_PROGRESS';
ALTER TYPE "NeedStatus" ADD VALUE 'MATCHED' BEFORE 'IN_PROGRESS';
ALTER TYPE "NeedStatus" ADD VALUE 'BUSINESS_RESPONDED' BEFORE 'IN_PROGRESS';
ALTER TYPE "NeedStatus" ADD VALUE 'COMPLETED' BEFORE 'CANCELLED';

-- AlterTable
-- NULL for needs accepted before this migration; readers fall back to "updatedAt".
ALTER TABLE "needs" ADD COLUMN     "inProgressAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "needs_status_inProgressAt_idx" ON "needs"("status", "inProgressAt");
