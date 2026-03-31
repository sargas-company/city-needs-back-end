-- CreateEnum
CREATE TYPE "GamificationEventType" AS ENUM ('COMPLETED_BOOKING', 'RATING_AFTER_BOOKING', 'PROFILE_COMPLETION');

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'GAMIFICATION_LEVEL_UP';

-- CreateTable
CREATE TABLE "gamification_point_balances" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "totalPoints" INTEGER NOT NULL DEFAULT 0,
    "currentLevel" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "gamification_point_balances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gamification_transactions" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "eventType" "GamificationEventType" NOT NULL,
    "points" INTEGER NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gamification_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gamification_level_up_events" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "fromLevel" INTEGER NOT NULL,
    "toLevel" INTEGER NOT NULL,
    "triggeredByTransactionId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gamification_level_up_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "gamification_point_balances_userId_key" ON "gamification_point_balances"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "gamification_transactions_idempotencyKey_key" ON "gamification_transactions"("idempotencyKey");

-- CreateIndex
CREATE INDEX "gamification_transactions_userId_eventType_createdAt_idx" ON "gamification_transactions"("userId", "eventType", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "gamification_level_up_events_triggeredByTransactionId_key" ON "gamification_level_up_events"("triggeredByTransactionId");

-- CreateIndex
CREATE INDEX "gamification_level_up_events_userId_createdAt_idx" ON "gamification_level_up_events"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "gamification_point_balances" ADD CONSTRAINT "gamification_point_balances_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gamification_transactions" ADD CONSTRAINT "gamification_transactions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gamification_level_up_events" ADD CONSTRAINT "gamification_level_up_events_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gamification_level_up_events" ADD CONSTRAINT "gamification_level_up_events_triggeredByTransactionId_fkey" FOREIGN KEY ("triggeredByTransactionId") REFERENCES "gamification_transactions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
