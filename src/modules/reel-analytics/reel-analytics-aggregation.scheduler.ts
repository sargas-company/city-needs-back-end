import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Queue } from 'bullmq';

const AGGREGATION_INTERVAL_MS = 10 * 60 * 1000; // 10 minutes
const JOB_NAME = 'reel-analytics-aggregate';

@Injectable()
export class ReelAnalyticsAggregationScheduler implements OnModuleInit {
  private readonly logger = new Logger(ReelAnalyticsAggregationScheduler.name);

  constructor(
    @InjectQueue('reel-analytics-aggregation')
    private readonly queue: Queue,
  ) {}

  async onModuleInit() {
    // Remove any stale repeatable jobs, then add fresh one
    const existing = await this.queue.getRepeatableJobs();
    for (const job of existing) {
      await this.queue.removeRepeatableByKey(job.key);
    }

    await this.queue.add(
      JOB_NAME,
      {},
      {
        repeat: { every: AGGREGATION_INTERVAL_MS },
        removeOnComplete: true,
        removeOnFail: 50,
      },
    );

    this.logger.log(`Scheduled ${JOB_NAME} every ${AGGREGATION_INTERVAL_MS / 60_000} min`);
  }
}
