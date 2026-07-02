-- CreateEnum
CREATE TYPE "LaunchProgramStatus" AS ENUM ('ACTIVE', 'LOCKED');

-- AlterTable
ALTER TABLE "businesses" ADD COLUMN     "launchDeadlineNotifiedAt" TIMESTAMP(3),
ADD COLUMN     "launchLockedAt" TIMESTAMP(3),
ADD COLUMN     "launchProgramStatus" "LaunchProgramStatus" NOT NULL DEFAULT 'ACTIVE';

-- AlterTable
ALTER TABLE "messages" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- CreateTable
CREATE TABLE "launch_program_settings" (
    "id" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "autoTrigger" BOOLEAN NOT NULL DEFAULT true,
    "opportunitiesTarget" INTEGER NOT NULL DEFAULT 5,
    "freePeriodMonths" INTEGER NOT NULL DEFAULT 3,
    "startedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "launch_program_settings_pkey" PRIMARY KEY ("id")
);
