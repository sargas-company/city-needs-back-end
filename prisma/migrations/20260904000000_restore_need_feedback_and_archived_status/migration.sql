-- Recovers schema changes that reached prisma/schema.prisma without a migration:
--   * the need feedback flow (NeedOutcomeStatus, need_feedbacks, needs.feedbackPromptSentAt,
--     NotificationType.NEED_FEEDBACK_REQUEST)
--   * NeedStatus.ARCHIVED / NeedAdminAction.UNARCHIVE and the need_audit_logs.adminUserId
--     foreign key, which 20260901070000_add_need_audit_log left out
-- Guarded with IF NOT EXISTS because some databases already received part of this
-- through `prisma db push`.

-- CreateEnum
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'NeedOutcomeStatus') THEN
    CREATE TYPE "NeedOutcomeStatus" AS ENUM ('PENDING', 'SOLVED', 'MATCHED_ONLY', 'UNSOLVED', 'NO_MATCH');
  END IF;
END $$;

-- AlterEnum
ALTER TYPE "NeedStatus" ADD VALUE IF NOT EXISTS 'ARCHIVED';
ALTER TYPE "NeedAdminAction" ADD VALUE IF NOT EXISTS 'UNARCHIVE';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'NEED_FEEDBACK_REQUEST';

-- AlterTable
ALTER TABLE "needs" ADD COLUMN IF NOT EXISTS "feedbackPromptSentAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE IF NOT EXISTS "need_feedbacks" (
    "id" TEXT NOT NULL,
    "needId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "wasContacted" BOOLEAN NOT NULL,
    "hiredBusiness" BOOLEAN NOT NULL,
    "hiredBusinessId" TEXT,
    "stillNeedHelp" BOOLEAN NOT NULL,
    "comments" TEXT,
    "outcomeStatus" "NeedOutcomeStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "need_feedbacks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "need_feedbacks_needId_key" ON "need_feedbacks"("needId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "need_feedbacks_userId_idx" ON "need_feedbacks"("userId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "need_feedbacks_outcomeStatus_idx" ON "need_feedbacks"("outcomeStatus");

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'need_audit_logs_adminUserId_fkey') THEN
    ALTER TABLE "need_audit_logs" ADD CONSTRAINT "need_audit_logs_adminUserId_fkey" FOREIGN KEY ("adminUserId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'need_feedbacks_needId_fkey') THEN
    ALTER TABLE "need_feedbacks" ADD CONSTRAINT "need_feedbacks_needId_fkey" FOREIGN KEY ("needId") REFERENCES "needs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'need_feedbacks_userId_fkey') THEN
    ALTER TABLE "need_feedbacks" ADD CONSTRAINT "need_feedbacks_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'need_feedbacks_hiredBusinessId_fkey') THEN
    ALTER TABLE "need_feedbacks" ADD CONSTRAINT "need_feedbacks_hiredBusinessId_fkey" FOREIGN KEY ("hiredBusinessId") REFERENCES "businesses"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
