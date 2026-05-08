import { FileType } from '@prisma/client';

export type AttachmentPayload = {
  id: string;
  fileId: string;
  url: string;
  type: FileType;
  mimeType: string | null;
  sizeBytes: number | null;
  originalName: string | null;
  position: number;
};

export type MessagePayload = {
  id: string;
  chatId: string;
  senderId: string;
  text: string | null;
  isEdited: boolean;
  isDeleted: boolean;
  createdAt: Date;
  status: 'sent' | 'read';
  attachments: AttachmentPayload[];
};
