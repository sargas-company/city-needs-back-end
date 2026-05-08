import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Param,
  ParseUUIDPipe,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { User } from '@prisma/client';
import { memoryStorage } from 'multer';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { DbUserAuthGuard } from 'src/common/guards/db-user-auth.guard';
import { successResponse } from 'src/common/utils/response.util';

import {
  CHAT_ATTACHMENT_ALLOWED_MIME_TYPES,
  CHAT_ATTACHMENT_MAX_FILE_SIZE_BYTES,
} from './chat-upload.constants';
import { ChatUploadService } from './chat-upload.service';
import { SwaggerDeleteChatAttachment, SwaggerUploadChatAttachment } from './chat.swagger';
import { UploadChatAttachmentDto } from './dto/upload-chat-attachment.dto';

@UseGuards(DbUserAuthGuard)
@Controller('uploads')
export class ChatUploadController {
  constructor(private readonly chatUploadService: ChatUploadService) {}

  @SwaggerUploadChatAttachment()
  @Post('chat')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: CHAT_ATTACHMENT_MAX_FILE_SIZE_BYTES, files: 1 },
      // Early rejection before the buffer is held in memory — service-level validation still runs.
      fileFilter: (_req, file, cb) => {
        if (CHAT_ATTACHMENT_ALLOWED_MIME_TYPES.has(file.mimetype)) {
          cb(null, true);
        } else {
          cb(new BadRequestException(`Unsupported file type: ${file.mimetype}`), false);
        }
      },
    }),
  )
  async uploadAttachment(
    @CurrentUser() user: User,
    @Body() dto: UploadChatAttachmentDto,
    @UploadedFile() file: Express.Multer.File,
  ) {
    if (!file) {
      throw new BadRequestException('file is required');
    }
    const data = await this.chatUploadService.uploadAttachment(user, dto.chatId, file);
    return successResponse({ data, message: 'Attachment uploaded' });
  }

  @SwaggerDeleteChatAttachment()
  @Delete('chat/:fileId')
  async deleteAttachment(
    @CurrentUser() user: User,
    @Param('fileId', new ParseUUIDPipe()) fileId: string,
  ) {
    await this.chatUploadService.deleteAttachment(user, fileId);
    return successResponse({ data: null, message: 'Attachment deleted' });
  }
}
