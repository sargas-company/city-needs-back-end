-- CreateEnum
CREATE TYPE "NeedNotificationStatus" AS ENUM ('ATTEMPTED', 'SENT', 'DELIVERED', 'OPENED', 'FAILED');

-- CreateEnum
CREATE TYPE "NeedNotificationFailure" AS ENUM ('NO_DEVICE', 'INVALID_TOKEN', 'PROVIDER_REJECTED', 'PROVIDER_UNAVAILABLE', 'INTERNAL_ERROR');

-- CreateTable
CREATE TABLE "need_notification_deliveries" (
    "id" TEXT NOT NULL,
    "needId" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "notificationId" TEXT,
    "status" "NeedNotificationStatus" NOT NULL DEFAULT 'ATTEMPTED',
    "failureReason" "NeedNotificationFailure",
    "failureDetail" TEXT,
    "attemptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "openedAt" TIMESTAMP(3),

    CONSTRAINT "need_notification_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "need_notification_deliveries_needId_idx" ON "need_notification_deliveries"("needId");

-- CreateIndex
CREATE INDEX "need_notification_deliveries_notificationId_idx" ON "need_notification_deliveries"("notificationId");

-- CreateIndex
CREATE UNIQUE INDEX "need_notification_deliveries_needId_businessId_key" ON "need_notification_deliveries"("needId", "businessId");

-- AddForeignKey
ALTER TABLE "need_notification_deliveries" ADD CONSTRAINT "need_notification_deliveries_needId_fkey" FOREIGN KEY ("needId") REFERENCES "needs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "need_notification_deliveries" ADD CONSTRAINT "need_notification_deliveries_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

