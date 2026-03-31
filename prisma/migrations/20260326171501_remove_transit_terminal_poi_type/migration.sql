-- AlterEnum
-- Remove TRANSIT_TERMINAL from PoiType enum

-- 1. Rename old enum
ALTER TYPE "PoiType" RENAME TO "PoiType_old";

-- 2. Create new enum without TRANSIT_TERMINAL
CREATE TYPE "PoiType" AS ENUM (
  'MUSEUM',
  'GALLERY',
  'MONUMENT',
  'MEMORIAL',
  'THEATRE',
  'CINEMA',
  'ARTS_CENTRE',
  'HERITAGE_SITE',
  'PUBLIC_ART',
  'VIEWPOINT',
  'ATTRACTION',
  'PARK',
  'ZOO',
  'AQUARIUM',
  'LIBRARY',
  'HOSPITAL',
  'POLICE_STATION',
  'GOVERNMENT_OFFICE',
  'OTHER'
);

-- 3. Alter column to use new enum
ALTER TABLE "pois" ALTER COLUMN "type" TYPE "PoiType" USING ("type"::text::"PoiType");

-- 4. Drop old enum
DROP TYPE "PoiType_old";

