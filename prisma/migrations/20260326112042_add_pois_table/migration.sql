-- CreateEnum
CREATE TYPE "PoiType" AS ENUM ('MUSEUM', 'GALLERY', 'MONUMENT', 'MEMORIAL', 'THEATRE', 'CINEMA', 'ARTS_CENTRE', 'HERITAGE_SITE', 'PUBLIC_ART', 'VIEWPOINT', 'ATTRACTION', 'PARK', 'ZOO', 'AQUARIUM', 'OTHER');

-- CreateTable
CREATE TABLE "pois" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "province" TEXT NOT NULL,
    "country" TEXT NOT NULL DEFAULT 'Canada',
    "name" TEXT NOT NULL,
    "normalizedName" TEXT NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "type" "PoiType" NOT NULL,
    "subtype" TEXT,
    "description" TEXT,
    "address" TEXT,
    "postalCode" TEXT,
    "district" TEXT,
    "website" TEXT,
    "phone" TEXT,
    "categoriesRaw" TEXT[],
    "raw" JSONB,
    "dedupeKey" TEXT NOT NULL,
    "importBatchId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pois_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pois_city_idx" ON "pois"("city");

-- CreateIndex
CREATE INDEX "pois_type_idx" ON "pois"("type");

-- CreateIndex
CREATE INDEX "pois_normalizedName_idx" ON "pois"("normalizedName");

-- CreateIndex
CREATE INDEX "pois_latitude_longitude_idx" ON "pois"("latitude", "longitude");

-- CreateIndex
CREATE INDEX "pois_dedupeKey_idx" ON "pois"("dedupeKey");

-- CreateIndex
CREATE INDEX "pois_city_type_idx" ON "pois"("city", "type");

-- CreateIndex
CREATE INDEX "pois_isActive_city_idx" ON "pois"("isActive", "city");

-- CreateIndex
CREATE UNIQUE INDEX "pois_source_sourceId_key" ON "pois"("source", "sourceId");
