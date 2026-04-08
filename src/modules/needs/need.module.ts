import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { FirebaseModule } from 'src/firebase/firebase.module';
import { PrismaService } from 'src/prisma/prisma.service';

import { NeedExpirationProcessor } from './need-expiration.processor';
import { NeedExpirationScheduler } from './need-expiration.scheduler';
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
  ],
  controllers: [NeedController],
  providers: [NeedService, NeedExpirationScheduler, NeedExpirationProcessor, PrismaService],
  exports: [NeedService],
})
export class NeedModule {}
