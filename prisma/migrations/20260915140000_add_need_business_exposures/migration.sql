-- CreateTable
CREATE TABLE "need_business_exposures" (
    "needId" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "need_business_exposures_pkey" PRIMARY KEY ("needId","businessId")
);

-- CreateIndex
CREATE INDEX "need_business_exposures_businessId_idx" ON "need_business_exposures"("businessId");

-- AddForeignKey
ALTER TABLE "need_business_exposures" ADD CONSTRAINT "need_business_exposures_needId_fkey" FOREIGN KEY ("needId") REFERENCES "needs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "need_business_exposures" ADD CONSTRAINT "need_business_exposures_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill. Until now the only lasting record of a match was a delivery row, kept for every need
-- ever dispatched; the current match rows add the pairs a backfill or rematch found without a
-- push. Only pairs across categories, like every later write: matches inside the business's own
-- category are counted by the report from the category and the service-area history. Earliest
-- instant per pair, so `createdAt` means "first matched".
INSERT INTO "need_business_exposures" ("needId", "businessId", "createdAt")
SELECT pairs."needId", pairs."businessId", MIN(pairs."at")
  FROM (
    SELECT "needId", "businessId", "attemptedAt" AS "at" FROM "need_notification_deliveries"
    UNION ALL
    SELECT "needId", "businessId", "createdAt" AS "at" FROM "need_business_matches"
  ) pairs
  JOIN "needs" n ON n."id" = pairs."needId"
  JOIN "businesses" b ON b."id" = pairs."businessId"
 WHERE n."categoryId" <> b."categoryId"
 GROUP BY pairs."needId", pairs."businessId"
ON CONFLICT DO NOTHING;
