import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, OnModuleDestroy } from '@nestjs/common';
import { Job } from 'bullmq';

import { ReelAnalyticsAggregationService } from './reel-analytics-aggregation.service';

@Processor('reel-analytics-aggregation', {
  concurrency: 1,
  lockDuration: 2 * 60 * 1000,
  stalledInterval: 60_000,
  maxStalledCount: 1,
})
export class ReelAnalyticsAggregationProcessor extends WorkerHost implements OnModuleDestroy {
  private readonly logger = new Logger(ReelAnalyticsAggregationProcessor.name);

  constructor(private readonly aggregationService: ReelAnalyticsAggregationService) {
    super();
  }

  async process(_job: Job): Promise<void> {
    await this.aggregationService.aggregate();
  }

  async onModuleDestroy() {
    await this.worker.close();
  }

  @OnWorkerEvent('completed')
  onCompleted(job: Job) {
    this.logger.debug(`Aggregation job ${job.id} completed`);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job, err: Error) {
    this.logger.error(`Aggregation job ${job.id} failed: ${err.message}`);
  }
}
