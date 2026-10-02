-- AlterTable
-- Optional terms of an offer (what is included/excluded, conditions, extra charges), separate
-- from the short `message`. Nullable, no backfill: existing offers simply have no details.
ALTER TABLE "offers" ADD COLUMN "details" VARCHAR(2000);
