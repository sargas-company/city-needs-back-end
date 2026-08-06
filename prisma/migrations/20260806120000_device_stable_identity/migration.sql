-- DropColumn
ALTER TABLE "devices" DROP COLUMN "lastSeenAt";

-- CreateIndex
CREATE UNIQUE INDEX "devices_userId_deviceId_key" ON "devices"("userId", "deviceId");
