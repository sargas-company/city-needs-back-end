-- CreateTable
CREATE TABLE "business_service_area_history" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "serviceAreaType" "ServiceAreaType" NOT NULL,
    "serviceRadiusKm" DOUBLE PRECISION NOT NULL,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "validFrom" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "business_service_area_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
-- DESC matches the lookup the activity report does per need: the newest row that
-- took effect no later than the need's createdAt.
CREATE INDEX "business_service_area_history_businessId_validFrom_idx" ON "business_service_area_history"("businessId", "validFrom" DESC);

-- AddForeignKey
ALTER TABLE "business_service_area_history" ADD CONSTRAINT "business_service_area_history_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Seed one row per existing business, carrying today's settings back to the day it registered.
--
-- This is what keeps the numbers from jumping on release: with the seed row in place the report
-- measures every past need against exactly the values it uses today, so it returns the same
-- counts it returned before this migration. Divergence starts only at the first real change,
-- which is the point.
--
-- The service area predates this table by one day (20260910090000_add_business_service_area),
-- so no business can have changed its area yet -- there is no earlier history to lose here.
INSERT INTO "business_service_area_history" ("id", "businessId", "serviceAreaType", "serviceRadiusKm", "lat", "lng", "validFrom")
SELECT gen_random_uuid(),
       b.id,
       b."serviceAreaType",
       b."serviceRadiusKm",
       l.lat,
       l.lng,
       b."createdAt"
  FROM "businesses" b
  LEFT JOIN "locations" l ON l."businessId" = b.id;
