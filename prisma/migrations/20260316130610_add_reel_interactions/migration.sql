-- CreateEnum
CREATE TYPE "ReelReportStatus" AS ENUM ('PENDING', 'REVIEWED', 'REJECTED', 'ACTION_TAKEN');

-- AlterTable
ALTER TABLE "reels" ADD COLUMN     "likesCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "reportsCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "savesCount" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "reel_likes" (
    "id" TEXT NOT NULL,
    "reelId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reel_likes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reel_saves" (
    "id" TEXT NOT NULL,
    "reelId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reel_saves_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reel_reports" (
    "id" TEXT NOT NULL,
    "reelId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "reason" TEXT,
    "status" "ReelReportStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reel_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "business_followers" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "business_followers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "reel_likes_userId_idx" ON "reel_likes"("userId");

-- CreateIndex
CREATE INDEX "reel_likes_reelId_idx" ON "reel_likes"("reelId");

-- CreateIndex
CREATE INDEX "reel_likes_reelId_createdAt_idx" ON "reel_likes"("reelId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "reel_likes_reelId_userId_key" ON "reel_likes"("reelId", "userId");

-- CreateIndex
CREATE INDEX "reel_saves_userId_idx" ON "reel_saves"("userId");

-- CreateIndex
CREATE INDEX "reel_saves_reelId_idx" ON "reel_saves"("reelId");

-- CreateIndex
CREATE INDEX "reel_saves_reelId_createdAt_idx" ON "reel_saves"("reelId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "reel_saves_reelId_userId_key" ON "reel_saves"("reelId", "userId");

-- CreateIndex
CREATE INDEX "reel_reports_reelId_idx" ON "reel_reports"("reelId");

-- CreateIndex
CREATE INDEX "reel_reports_status_idx" ON "reel_reports"("status");

-- CreateIndex
CREATE INDEX "reel_reports_reelId_status_idx" ON "reel_reports"("reelId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "reel_reports_reelId_userId_key" ON "reel_reports"("reelId", "userId");

-- CreateIndex
CREATE INDEX "business_followers_userId_idx" ON "business_followers"("userId");

-- CreateIndex
CREATE INDEX "business_followers_businessId_idx" ON "business_followers"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "business_followers_businessId_userId_key" ON "business_followers"("businessId", "userId");

-- AddForeignKey
ALTER TABLE "reel_likes" ADD CONSTRAINT "reel_likes_reelId_fkey" FOREIGN KEY ("reelId") REFERENCES "reels"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reel_likes" ADD CONSTRAINT "reel_likes_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reel_saves" ADD CONSTRAINT "reel_saves_reelId_fkey" FOREIGN KEY ("reelId") REFERENCES "reels"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reel_saves" ADD CONSTRAINT "reel_saves_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reel_reports" ADD CONSTRAINT "reel_reports_reelId_fkey" FOREIGN KEY ("reelId") REFERENCES "reels"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reel_reports" ADD CONSTRAINT "reel_reports_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_followers" ADD CONSTRAINT "business_followers_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_followers" ADD CONSTRAINT "business_followers_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
