-- CreateTable
CREATE TABLE "need_business_matches" (
    "needId" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "need_business_matches_pkey" PRIMARY KEY ("needId","businessId")
);

-- CreateIndex
CREATE INDEX "need_business_matches_businessId_idx" ON "need_business_matches"("businessId");

-- AddForeignKey
ALTER TABLE "need_business_matches" ADD CONSTRAINT "need_business_matches_needId_fkey" FOREIGN KEY ("needId") REFERENCES "needs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "need_business_matches" ADD CONSTRAINT "need_business_matches_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill: every business an active need was already dispatched to. Until now a delivery row
-- was the only record of a match, and without this seed those needs would drop out of feeds of
-- businesses outside their category the moment the feed starts reading this table. Needs that
-- are no longer active are skipped -- the expiration cron would delete their rows anyway.
INSERT INTO "need_business_matches" ("needId", "businessId", "createdAt")
SELECT d."needId", d."businessId", d."attemptedAt"
  FROM "need_notification_deliveries" d
  JOIN "needs" n ON n."id" = d."needId"
 WHERE n."status" IN ('OPEN', 'MATCHED', 'BUSINESS_RESPONDED')
   AND n."expiresAt" > CURRENT_TIMESTAMP
ON CONFLICT DO NOTHING;
