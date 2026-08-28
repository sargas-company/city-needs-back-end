-- Repair rows whose ownerUserId / notificationId point at records that do not exist,
-- otherwise the new foreign keys cannot be created.
UPDATE "need_notification_deliveries" d
SET "ownerUserId" = b."ownerUserId"
FROM "businesses" b
WHERE b."id" = d."businessId"
  AND NOT EXISTS (SELECT 1 FROM "users" u WHERE u."id" = d."ownerUserId");

UPDATE "need_notification_deliveries" d
SET "notificationId" = NULL
WHERE d."notificationId" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "notifications" n WHERE n."id" = d."notificationId");

-- CreateIndex
CREATE INDEX "need_notification_deliveries_businessId_idx" ON "need_notification_deliveries"("businessId");

-- CreateIndex
CREATE INDEX "need_notification_deliveries_ownerUserId_idx" ON "need_notification_deliveries"("ownerUserId");

-- AddForeignKey
ALTER TABLE "need_notification_deliveries" ADD CONSTRAINT "need_notification_deliveries_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "need_notification_deliveries" ADD CONSTRAINT "need_notification_deliveries_notificationId_fkey" FOREIGN KEY ("notificationId") REFERENCES "notifications"("id") ON DELETE SET NULL ON UPDATE CASCADE;
