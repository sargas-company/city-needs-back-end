import { Module } from '@nestjs/common';
import { FirebaseModule } from 'src/firebase/firebase.module';
import { NotificationsModule } from 'src/modules/notifications/notifications.module';
import { PrismaModule } from 'src/prisma/prisma.module';
import { StorageModule } from 'src/storage/storage.module';

import { ChatUploadCleanupService } from './chat-upload-cleanup.service';
import { ChatUploadController } from './chat-upload.controller';
import { ChatUploadService } from './chat-upload.service';
import { ChatController } from './chat.controller';
import { ChatGateway } from './chat.gateway';
import { ChatService } from './chat.service';

@Module({
  imports: [FirebaseModule, NotificationsModule, PrismaModule, StorageModule],
  controllers: [ChatController, ChatUploadController],
  providers: [ChatService, ChatGateway, ChatUploadService, ChatUploadCleanupService],
  exports: [ChatService],
})
export class ChatModule {}
