-- CreateEnum
CREATE TYPE "FollowAction" AS ENUM ('FOLLOW', 'UNFOLLOW');

-- CreateEnum
CREATE TYPE "FollowSource" AS ENUM ('REEL', 'PROFILE', 'SEARCH', 'OTHER');

-- AlterTable
ALTER TABLE "business_followers" ADD COLUMN     "reelId" TEXT,
ADD COLUMN     "source" "FollowSource";

-- CreateTable
CREATE TABLE "business_follow_events" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "action" "FollowAction" NOT NULL,
    "source" "FollowSource",
    "reelId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "business_follow_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "business_follow_events_businessId_createdAt_idx" ON "business_follow_events"("businessId", "createdAt");

-- CreateIndex
CREATE INDEX "business_follow_events_reelId_action_createdAt_idx" ON "business_follow_events"("reelId", "action", "createdAt");

-- CreateIndex
CREATE INDEX "business_follow_events_businessId_reelId_idx" ON "business_follow_events"("businessId", "reelId");

-- CreateIndex
CREATE INDEX "business_follow_events_userId_idx" ON "business_follow_events"("userId");

-- CreateIndex
CREATE INDEX "business_followers_reelId_idx" ON "business_followers"("reelId");

-- AddForeignKey
ALTER TABLE "business_followers" ADD CONSTRAINT "business_followers_reelId_fkey" FOREIGN KEY ("reelId") REFERENCES "reels"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_follow_events" ADD CONSTRAINT "business_follow_events_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_follow_events" ADD CONSTRAINT "business_follow_events_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_follow_events" ADD CONSTRAINT "business_follow_events_reelId_fkey" FOREIGN KEY ("reelId") REFERENCES "reels"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Partial index for reel follower analytics queries
CREATE INDEX "idx_follow_events_reel_follow"
ON "business_follow_events" ("reelId", "createdAt")
WHERE "reelId" IS NOT NULL AND "action" = 'FOLLOW';
