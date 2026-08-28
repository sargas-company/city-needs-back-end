-- The recipient of a need push is always the owner of the matched business, and
-- `businesses.ownerUserId` is unique, so the column duplicated a value that the join
-- already yields. Nothing ever read it.

-- DropForeignKey
ALTER TABLE "need_notification_deliveries" DROP CONSTRAINT "need_notification_deliveries_ownerUserId_fkey";

-- DropIndex
DROP INDEX "need_notification_deliveries_ownerUserId_idx";

-- AlterTable
ALTER TABLE "need_notification_deliveries" DROP COLUMN "ownerUserId";
