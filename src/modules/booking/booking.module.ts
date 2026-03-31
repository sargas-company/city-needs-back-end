import { Module } from '@nestjs/common';
import { FirebaseModule } from 'src/firebase/firebase.module';
import { NotificationsModule } from 'src/modules/notifications/notifications.module';
import { PrismaService } from 'src/prisma/prisma.service';

import { BookingController } from './booking.controller';
import { BookingService } from './booking.service';
import { GamificationModule } from '../gamification/gamification.module';

@Module({
  imports: [FirebaseModule, NotificationsModule, GamificationModule],
  controllers: [BookingController],
  providers: [BookingService, PrismaService],
  exports: [BookingService],
})
export class BookingModule {}
