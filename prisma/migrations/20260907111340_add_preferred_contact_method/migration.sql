-- CreateEnum
CREATE TYPE "ContactMethod" AS ENUM ('CALL', 'SMS', 'WHATSAPP', 'EMAIL');

-- AlterTable
ALTER TABLE "businesses" ADD COLUMN     "preferredContactMethod" "ContactMethod" DEFAULT 'CALL';
