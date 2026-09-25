-- AlterTable
-- Set when an admin moves the business into a category that requires verification without an
-- approved one: the admin's move counts in place of that verification. NULL for every existing
-- business -- nothing to backfill, no such move has happened yet.
ALTER TABLE "businesses" ADD COLUMN "verificationWaivedAt" TIMESTAMP(3),
ADD COLUMN "verificationWaivedByAdminId" TEXT;
