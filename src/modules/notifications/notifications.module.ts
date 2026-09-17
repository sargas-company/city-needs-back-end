import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { BullBoardModule } from '@bull-board/nestjs';
import { Module } from '@nestjs/common';
import { ApnsModule } from 'src/apns/apns.module';
import { FirebaseModule } from 'src/firebase/firebase.module';
import { QueueModule } from 'src/modules/queue/queue.module';
import { PrismaModule } from 'src/prisma/prisma.module';

import { NeedMatchingService } from './need-matching.service';
import { NotificationsController } from './notifications.controller';
import { NotificationsProcessor } from './notifications.processor';
import { NotificationsService } from './notifications.service';
import { MailModule } from '../mail/mail.module';
import { SearchTermsModule } from '../search-terms/search-terms.module';
import { ServiceRelationsModule } from '../service-relations/service-relations.module';

@Module({
  imports: [
    PrismaModule,
    ApnsModule,
    FirebaseModule,
    QueueModule,
    MailModule,
    SearchTermsModule,
    ServiceRelationsModule,
    BullBoardModule.forFeature({
      name: 'notifications',
      adapter: BullMQAdapter,
    }),
  ],
  controllers: [NotificationsController],
  providers: [NotificationsService, NotificationsProcessor, NeedMatchingService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
