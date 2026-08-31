import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { FirebaseModule } from 'src/firebase/firebase.module';
import { PrismaService } from 'src/prisma/prisma.service';

import { NeedExpirationProcessor } from './need-expiration.processor';
import { NeedExpirationScheduler } from './need-expiration.scheduler';
import { NeedFeedbackProcessor } from './need-feedback.processor';
import { NeedFeedbackScheduler } from './need-feedback.scheduler';
import { NeedController } from './need.controller';
import { NeedService } from './need.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { OfferModule } from '../offers/offer.module';

@Module({
  imports: [
    FirebaseModule,
    OfferModule,
    NotificationsModule,
    BullModule.registerQueue({ name: 'need-expiration' }),
    BullModule.registerQueue({ name: 'need-feedback' }),
  ],
  controllers: [NeedController],
  providers: [
    NeedService,
    NeedExpirationScheduler,
    NeedExpirationProcessor,
    NeedFeedbackScheduler,
    NeedFeedbackProcessor,
    PrismaService,
  ],
  exports: [NeedService],
})
export class NeedModule {}
