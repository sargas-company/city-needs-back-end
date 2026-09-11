-- CreateEnum
CREATE TYPE "ServiceAreaType" AS ENUM ('RADIUS', 'REMOTE');

-- AlterTable
-- RADIUS + 20 km is exactly today's behaviour: matching used the global
-- NEARBY_NEED_RADIUS_KM constant (default 20) for every business. Existing rows
-- keep working unchanged, so no backfill is needed.
ALTER TABLE "businesses" ADD COLUMN     "serviceAreaType" "ServiceAreaType" NOT NULL DEFAULT 'RADIUS',
ADD COLUMN     "serviceRadiusKm" DOUBLE PRECISION NOT NULL DEFAULT 20,
ADD COLUMN     "acceptsLongDistance" BOOLEAN NOT NULL DEFAULT false;
