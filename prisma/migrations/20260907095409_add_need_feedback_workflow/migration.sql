-- CreateEnum
CREATE TYPE "NeedOutcomeStatus" AS ENUM ('PENDING', 'SOLVED', 'MATCHED_ONLY', 'UNSOLVED', 'NO_MATCH');

-- AlterEnum
ALTER TYPE "NeedAdminAction" ADD VALUE 'UNARCHIVE';

-- AlterEnum
ALTER TYPE "NeedStatus" ADD VALUE 'ARCHIVED';

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'NEED_FEEDBACK_REQUEST';

-- AlterTable
ALTER TABLE "needs" ADD COLUMN     "feedbackPromptSentAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "need_feedbacks" (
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
CREATE UNIQUE INDEX "need_feedbacks_needId_key" ON "need_feedbacks"("needId");

-- CreateIndex
CREATE INDEX "need_feedbacks_userId_idx" ON "need_feedbacks"("userId");

-- CreateIndex
CREATE INDEX "need_feedbacks_outcomeStatus_idx" ON "need_feedbacks"("outcomeStatus");

-- AddForeignKey
ALTER TABLE "need_audit_logs" ADD CONSTRAINT "need_audit_logs_adminUserId_fkey" FOREIGN KEY ("adminUserId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "need_feedbacks" ADD CONSTRAINT "need_feedbacks_needId_fkey" FOREIGN KEY ("needId") REFERENCES "needs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "need_feedbacks" ADD CONSTRAINT "need_feedbacks_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "need_feedbacks" ADD CONSTRAINT "need_feedbacks_hiredBusinessId_fkey" FOREIGN KEY ("hiredBusinessId") REFERENCES "businesses"("id") ON DELETE SET NULL ON UPDATE CASCADE;
