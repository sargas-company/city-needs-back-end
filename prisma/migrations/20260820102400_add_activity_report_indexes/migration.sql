-- CreateIndex
CREATE INDEX "notifications_userId_type_idx" ON "notifications"("userId", "type");

-- CreateIndex
CREATE INDEX "messages_senderId_chatId_idx" ON "messages"("senderId", "chatId");
