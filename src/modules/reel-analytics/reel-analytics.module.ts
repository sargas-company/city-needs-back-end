import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { FirebaseModule } from 'src/firebase/firebase.module';
import { PrismaModule } from 'src/prisma/prisma.module';

import { ReelAnalyticsAggregationProcessor } from './reel-analytics-aggregation.processor';
import { ReelAnalyticsAggregationScheduler } from './reel-analytics-aggregation.scheduler';
import { ReelAnalyticsAggregationService } from './reel-analytics-aggregation.service';
import { ReelAnalyticsController } from './reel-analytics.controller';
import { ReelAnalyticsService } from './reel-analytics.service';

@Module({
  imports: [
    PrismaModule,
    FirebaseModule,
    BullModule.registerQueue({ name: 'reel-analytics-aggregation' }),
  ],
  controllers: [ReelAnalyticsController],
  providers: [
    ReelAnalyticsService,
    ReelAnalyticsAggregationService,
    ReelAnalyticsAggregationProcessor,
    ReelAnalyticsAggregationScheduler,
  ],
  exports: [ReelAnalyticsAggregationService],
})
export class ReelAnalyticsModule {}
