-- CreateTable
CREATE TABLE "reel_view_events" (
    "id" TEXT NOT NULL,
    "reelId" TEXT NOT NULL,
    "viewerUserId" TEXT,
    "sessionId" TEXT,
    "watchTimeSec" INTEGER NOT NULL,
    "completed" BOOLEAN NOT NULL,
    "source" "AnalyticsSource",
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reel_view_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reel_analytics_daily" (
    "id" TEXT NOT NULL,
    "reelId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "source" "AnalyticsSource" NOT NULL,
    "viewsCount" INTEGER NOT NULL DEFAULT 0,
    "uniqueViewers" INTEGER NOT NULL DEFAULT 0,
    "completedViews" INTEGER NOT NULL DEFAULT 0,
    "totalWatchTime" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "reel_analytics_daily_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reel_unique_views" (
    "id" TEXT NOT NULL,
    "reelId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "source" "AnalyticsSource" NOT NULL,

    CONSTRAINT "reel_unique_views_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "analytics_cursors" (
    "key" TEXT NOT NULL,
    "lastProcessedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "analytics_cursors_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "reel_view_events_reelId_idx" ON "reel_view_events"("reelId");

-- CreateIndex
CREATE INDEX "reel_view_events_viewerUserId_idx" ON "reel_view_events"("viewerUserId");

-- CreateIndex
CREATE INDEX "reel_view_events_sessionId_idx" ON "reel_view_events"("sessionId");

-- CreateIndex
CREATE INDEX "reel_view_events_createdAt_idx" ON "reel_view_events"("createdAt");

-- CreateIndex
CREATE INDEX "reel_view_events_reelId_createdAt_idx" ON "reel_view_events"("reelId", "createdAt");

-- CreateIndex
CREATE INDEX "reel_view_events_sessionId_createdAt_idx" ON "reel_view_events"("sessionId", "createdAt");

-- CreateIndex
CREATE INDEX "reel_analytics_daily_date_idx" ON "reel_analytics_daily"("date");

-- CreateIndex
CREATE INDEX "reel_analytics_daily_reelId_date_idx" ON "reel_analytics_daily"("reelId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "reel_analytics_daily_reelId_date_source_key" ON "reel_analytics_daily"("reelId", "date", "source");

-- CreateIndex
CREATE INDEX "reel_unique_views_date_idx" ON "reel_unique_views"("date");

-- CreateIndex
CREATE INDEX "reel_unique_views_reelId_date_idx" ON "reel_unique_views"("reelId", "date");

-- CreateIndex
CREATE INDEX "reel_unique_views_reelId_date_source_idx" ON "reel_unique_views"("reelId", "date", "source");

-- CreateIndex
CREATE UNIQUE INDEX "reel_unique_views_reelId_userId_date_source_key" ON "reel_unique_views"("reelId", "userId", "date", "source");

-- AddForeignKey
ALTER TABLE "reel_view_events" ADD CONSTRAINT "reel_view_events_reelId_fkey" FOREIGN KEY ("reelId") REFERENCES "reels"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reel_view_events" ADD CONSTRAINT "reel_view_events_viewerUserId_fkey" FOREIGN KEY ("viewerUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reel_analytics_daily" ADD CONSTRAINT "reel_analytics_daily_reelId_fkey" FOREIGN KEY ("reelId") REFERENCES "reels"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reel_unique_views" ADD CONSTRAINT "reel_unique_views_reelId_fkey" FOREIGN KEY ("reelId") REFERENCES "reels"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reel_unique_views" ADD CONSTRAINT "reel_unique_views_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
