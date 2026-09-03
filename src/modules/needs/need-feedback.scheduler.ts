import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Queue } from 'bullmq';

const FEEDBACK_INTERVAL_MS = 15 * 60 * 1000; // 15 minutes
export const NEED_FEEDBACK_JOB = 'need-feedback-job';

@Injectable()
export class NeedFeedbackScheduler implements OnModuleInit {
  private readonly logger = new Logger(NeedFeedbackScheduler.name);

  constructor(
    @InjectQueue('need-feedback')
    private readonly queue: Queue,
  ) {}

  async onModuleInit() {
    const existing = await this.queue.getRepeatableJobs();
    for (const job of existing) {
      await this.queue.removeRepeatableByKey(job.key);
    }

    await this.queue.add(
      NEED_FEEDBACK_JOB,
      {},
      {
        repeat: { every: FEEDBACK_INTERVAL_MS },
        removeOnComplete: true,
        removeOnFail: 50,
      },
    );

    this.logger.log(
      `Scheduled ${NEED_FEEDBACK_JOB} every ${FEEDBACK_INTERVAL_MS / 60_000} min`,
    );
  }
}
