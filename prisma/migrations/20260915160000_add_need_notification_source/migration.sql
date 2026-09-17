-- CreateEnum
CREATE TYPE "NeedNotificationSource" AS ENUM ('NEED_CREATED', 'SERVICE_AREA_EXPANDED', 'SERVICE_MATCH');

-- AlterTable
-- Nullable, no backfill: existing rows cannot be told apart reliably, and nothing reads the source
-- of a past push -- the SERVICE_MATCH push budget only looks at the last half hour.
ALTER TABLE "need_notification_deliveries" ADD COLUMN "source" "NeedNotificationSource";
