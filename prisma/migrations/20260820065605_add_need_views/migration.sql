-- CreateTable
CREATE TABLE "need_views" (
    "id" TEXT NOT NULL,
    "needId" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "need_views_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "need_views_businessId_idx" ON "need_views"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "need_views_needId_businessId_key" ON "need_views"("needId", "businessId");

-- AddForeignKey
ALTER TABLE "need_views" ADD CONSTRAINT "need_views_needId_fkey" FOREIGN KEY ("needId") REFERENCES "needs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "need_views" ADD CONSTRAINT "need_views_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
