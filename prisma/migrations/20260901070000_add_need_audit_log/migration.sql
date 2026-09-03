-- CreateEnum
CREATE TYPE "NeedAdminAction" AS ENUM ('CORRECT_CATEGORY', 'RERUN_MATCHING', 'RESEND_NOTIFICATIONS', 'CLOSE', 'CANCEL', 'ARCHIVE');

-- CreateTable
CREATE TABLE "need_audit_logs" (
    "id" TEXT NOT NULL,
    "needId" TEXT NOT NULL,
    "adminUserId" TEXT NOT NULL,
    "action" "NeedAdminAction" NOT NULL,
    "meta" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "need_audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "need_audit_logs_needId_createdAt_idx" ON "need_audit_logs"("needId", "createdAt");

-- CreateIndex
CREATE INDEX "need_audit_logs_adminUserId_createdAt_idx" ON "need_audit_logs"("adminUserId", "createdAt");

-- AddForeignKey
ALTER TABLE "need_audit_logs" ADD CONSTRAINT "need_audit_logs_needId_fkey" FOREIGN KEY ("needId") REFERENCES "needs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
