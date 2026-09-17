-- The BusinessNeedResponse model came in from `production` without a migration. Written to be
-- idempotent so it also applies cleanly to a database where the table was already created by
-- `prisma db push`.

-- CreateEnum
DO $$ BEGIN
  CREATE TYPE "BusinessNeedResponseType" AS ENUM ('INTERESTED', 'CONTACTED_USER', 'NOT_RELEVANT', 'TOO_FAR', 'UNAVAILABLE', 'ALREADY_COMPLETED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "business_need_responses" (
    "id" TEXT NOT NULL,
    "needId" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "response" "BusinessNeedResponseType" NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "business_need_responses_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "business_need_responses_businessId_idx" ON "business_need_responses"("businessId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "business_need_responses_needId_idx" ON "business_need_responses"("needId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "business_need_responses_response_idx" ON "business_need_responses"("response");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "business_need_responses_needId_businessId_key" ON "business_need_responses"("needId", "businessId");

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "business_need_responses" ADD CONSTRAINT "business_need_responses_needId_fkey" FOREIGN KEY ("needId") REFERENCES "needs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "business_need_responses" ADD CONSTRAINT "business_need_responses_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
