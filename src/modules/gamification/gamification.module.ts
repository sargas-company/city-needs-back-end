import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { BullBoardModule } from '@bull-board/nestjs';
import { Module } from '@nestjs/common';
import { FirebaseModule } from 'src/firebase/firebase.module';
import { NotificationsModule } from 'src/modules/notifications/notifications.module';
import { QueueModule } from 'src/modules/queue/queue.module';
import { PrismaModule } from 'src/prisma/prisma.module';

import { GamificationController } from './gamification.controller';
import { GamificationListener } from './gamification.listener';
import { GamificationProcessor } from './gamification.processor';
import { GamificationService } from './gamification.service';

@Module({
  imports: [
    PrismaModule,
    FirebaseModule,
    QueueModule,
    NotificationsModule,
    BullBoardModule.forFeature({
      name: 'gamification',
      adapter: BullMQAdapter,
    }),
  ],
  controllers: [GamificationController],
  providers: [GamificationService, GamificationProcessor, GamificationListener],
  exports: [GamificationService],
})
export class GamificationModule {}
