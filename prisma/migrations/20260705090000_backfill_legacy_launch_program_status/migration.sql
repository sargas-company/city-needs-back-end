-- Safety net: any business that existed before the FREE status/activatedAt
-- feature must remain ACTIVE (its trial already runs from createdAt), never
-- fall back to the new FREE default. Under normal migration ordering this is
-- a no-op, since the earlier `ADD COLUMN ... DEFAULT 'ACTIVE'` migration
-- already stamped ACTIVE on every pre-existing row before this one runs.
UPDATE "businesses" SET "launchProgramStatus" = 'ACTIVE'
WHERE "launchProgramStatus" = 'FREE';
