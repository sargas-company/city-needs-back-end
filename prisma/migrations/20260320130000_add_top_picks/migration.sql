-- CreateTable
CREATE TABLE "top_pick_groups" (
    "id" TEXT NOT NULL,
    "cityCode" TEXT NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "top_pick_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "top_pick_items" (
    "id" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "top_pick_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "top_pick_groups_cityCode_isActive_startAt_endAt_idx" ON "top_pick_groups"("cityCode", "isActive", "startAt", "endAt");

-- CreateIndex
CREATE UNIQUE INDEX "top_pick_items_groupId_businessId_key" ON "top_pick_items"("groupId", "businessId");

-- CreateIndex
CREATE UNIQUE INDEX "top_pick_items_groupId_position_key" ON "top_pick_items"("groupId", "position");

-- CreateIndex
CREATE INDEX "top_pick_items_businessId_idx" ON "top_pick_items"("businessId");

-- AddForeignKey
ALTER TABLE "top_pick_items" ADD CONSTRAINT "top_pick_items_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "top_pick_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "top_pick_items" ADD CONSTRAINT "top_pick_items_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Partial unique index: only ONE active group per city
CREATE UNIQUE INDEX "one_active_top_pick_group_per_city" ON "top_pick_groups" ("cityCode") WHERE "isActive" = true;
