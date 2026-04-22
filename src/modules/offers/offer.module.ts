import { Module } from '@nestjs/common';
import { FirebaseModule } from 'src/firebase/firebase.module';
import { NotificationsModule } from 'src/modules/notifications/notifications.module';
import { PrismaService } from 'src/prisma/prisma.service';

import { OfferController } from './offer.controller';
import { OfferService } from './offer.service';

@Module({
  imports: [FirebaseModule, NotificationsModule],
  controllers: [OfferController],
  providers: [OfferService, PrismaService],
  exports: [OfferService],
})
export class OfferModule {}
