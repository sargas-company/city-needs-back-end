import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

@Module({
  imports: [
    BullModule.registerQueue({
      name: 'video-processing',
    }),
    BullModule.registerQueue({
      name: 'notifications',
    }),
    BullModule.registerQueue({
      name: 'gamification',
    }),
    BullModule.registerQueue({
      name: 'need-expiration',
    }),
  ],
  providers: [],
  exports: [BullModule],
})
export class QueueModule {}
