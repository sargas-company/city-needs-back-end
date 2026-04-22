import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Queue } from 'bullmq';

const EXPIRATION_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes
export const NEED_EXPIRATION_JOB = 'need-expiration-job';

@Injectable()
export class NeedExpirationScheduler implements OnModuleInit {
  private readonly logger = new Logger(NeedExpirationScheduler.name);

  constructor(
    @InjectQueue('need-expiration')
    private readonly queue: Queue,
  ) {}

  async onModuleInit() {
    const existing = await this.queue.getRepeatableJobs();
    for (const job of existing) {
      await this.queue.removeRepeatableByKey(job.key);
    }

    await this.queue.add(
      NEED_EXPIRATION_JOB,
      {},
      {
        repeat: { every: EXPIRATION_INTERVAL_MS },
        removeOnComplete: true,
        removeOnFail: 50,
      },
    );

    this.logger.log(
      `Scheduled ${NEED_EXPIRATION_JOB} every ${EXPIRATION_INTERVAL_MS / 60_000} min`,
    );
  }
}
