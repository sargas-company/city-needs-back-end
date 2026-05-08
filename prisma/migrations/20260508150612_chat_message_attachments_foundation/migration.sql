/*
  Warnings:

  - Added the required column `updatedAt` to the `messages` table without a default value. This is not possible if the table is not empty.

*/
-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


-- AlterEnum
ALTER TYPE "FileType" ADD VALUE 'CHAT_IMAGE';
ALTER TYPE "FileType" ADD VALUE 'CHAT_VIDEO';
ALTER TYPE "FileType" ADD VALUE 'CHAT_FILE';
ALTER TYPE "FileType" ADD VALUE 'CHAT_AUDIO';

-- AlterTable
ALTER TABLE "files"
ADD COLUMN "chatId" TEXT,
ADD COLUMN "uploadedByUserId" TEXT;

-- messages:
-- isDeleted/isEdited already added by previous migration
ALTER TABLE "messages"
ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ALTER COLUMN "text" DROP NOT NULL;

-- CreateTable
CREATE TABLE "message_attachments" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "message_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "message_attachments_messageId_position_idx"
ON "message_attachments"("messageId", "position");

CREATE UNIQUE INDEX "message_attachments_messageId_fileId_key"
ON "message_attachments"("messageId", "fileId");

CREATE UNIQUE INDEX "message_attachments_fileId_key"
ON "message_attachments"("fileId");

CREATE INDEX "files_uploadedByUserId_idx"
ON "files"("uploadedByUserId");

CREATE INDEX "files_chatId_idx"
ON "files"("chatId");

-- AddForeignKey
ALTER TABLE "files"
ADD CONSTRAINT "files_uploadedByUserId_fkey"
FOREIGN KEY ("uploadedByUserId")
REFERENCES "users"("id")
ON DELETE SET NULL
ON UPDATE CASCADE;

ALTER TABLE "files"
ADD CONSTRAINT "files_chatId_fkey"
FOREIGN KEY ("chatId")
REFERENCES "chats"("id")
ON DELETE SET NULL
ON UPDATE CASCADE;

ALTER TABLE "message_attachments"
ADD CONSTRAINT "message_attachments_messageId_fkey"
FOREIGN KEY ("messageId")
REFERENCES "messages"("id")
ON DELETE CASCADE
ON UPDATE CASCADE;

ALTER TABLE "message_attachments"
ADD CONSTRAINT "message_attachments_fileId_fkey"
FOREIGN KEY ("fileId")
REFERENCES "files"("id")
ON DELETE CASCADE
ON UPDATE CASCADE;