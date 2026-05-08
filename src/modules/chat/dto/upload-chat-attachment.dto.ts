import { IsUUID } from 'class-validator';

export class UploadChatAttachmentDto {
  @IsUUID()
  chatId!: string;
}
