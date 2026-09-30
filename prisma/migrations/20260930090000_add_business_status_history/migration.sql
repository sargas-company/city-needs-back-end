-- CreateTable
-- Append-only log of each business's status, one row per change. Read by the admin activity
-- report and the need match counters (buildNeedReceivedInCategorySql): a need counts for a
-- business only for the time the business was ACTIVE, the only status dispatch and matching
-- reach. Without it a business that sat in PENDING for days before approval, or was suspended
-- for a while, is credited with every need of its category in that time.
--
-- The id is a sequence, not a uuid: it orders two rows with the same validFrom -- a business
-- created and activated in one transaction -- in the order they were written.
CREATE TABLE "business_status_history" (
    "id" BIGSERIAL NOT NULL,
    "businessId" TEXT NOT NULL,
    "status" "BusinessStatus" NOT NULL,
    "validFrom" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "business_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "business_status_history_businessId_validFrom_idx" ON "business_status_history"("businessId", "validFrom");

-- AddForeignKey
ALTER TABLE "business_status_history" ADD CONSTRAINT "business_status_history_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Seed. The status history before this migration is lost, so every existing business gets an
-- ACTIVE row from the day it registered, and one with its current status from now on if that is
-- not ACTIVE. The past keeps counting exactly as it did before this migration -- no business
-- loses needs on release -- and the log is exact from the first change after it. Seeding the
-- current status from createdAt instead would take from a business suspended today everything
-- it received while it was active.
INSERT INTO "business_status_history" ("businessId", "status", "validFrom")
SELECT b."id", 'ACTIVE', b."createdAt"
  FROM "businesses" b
 ORDER BY b."createdAt", b."id";

INSERT INTO "business_status_history" ("businessId", "status", "validFrom")
SELECT b."id", b."status", GREATEST(now() AT TIME ZONE 'UTC', b."createdAt")
  FROM "businesses" b
 WHERE b."status" <> 'ACTIVE'
 ORDER BY b."createdAt", b."id";

-- Written by a trigger rather than by the application: the status changes in a dozen places --
-- onboarding, admin activation, suspension and its reversal, verification review -- and a
-- missed one would silently leave a period out of the log. The trigger also covers changes made
-- by hand in a SQL client and by later migrations.
--
-- A new business takes effect from its createdAt, like the service-area seed. A change takes
-- effect now, in UTC like every timestamp the application writes, but never before the latest
-- row: createdAt may come from the application's clock, and a row that sorted before the one it
-- replaces would put the business back in its previous status.
CREATE OR REPLACE FUNCTION businesses_record_status() RETURNS trigger AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        INSERT INTO "business_status_history" ("businessId", "status", "validFrom")
        VALUES (NEW."id", NEW."status", NEW."createdAt");
    ELSIF NEW."status" IS DISTINCT FROM OLD."status" THEN
        INSERT INTO "business_status_history" ("businessId", "status", "validFrom")
        SELECT NEW."id", NEW."status",
               GREATEST(now() AT TIME ZONE 'UTC', COALESCE(max(h."validFrom"), '-infinity'))
          FROM "business_status_history" h
         WHERE h."businessId" = NEW."id";
    END IF;

    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS businesses_record_status_aiu ON "businesses";

CREATE TRIGGER businesses_record_status_aiu
    AFTER INSERT OR UPDATE OF "status" ON "businesses"
    FOR EACH ROW EXECUTE FUNCTION businesses_record_status();
