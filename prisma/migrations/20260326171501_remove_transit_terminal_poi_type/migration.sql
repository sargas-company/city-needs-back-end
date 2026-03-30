-- AlterEnum
-- Remove TRANSIT_TERMINAL from PoiType enum
ALTER TYPE "PoiType" RENAME TO "PoiType_old";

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

ALTER TABLE "pois" ALTER COLUMN "type" TYPE "PoiType" USING ("type"::text::"PoiType");

DROP TYPE "PoiType_old";
