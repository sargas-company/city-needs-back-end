import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Queue } from 'bullmq';

const LOCK_INTERVAL_MS = 60 * 60 * 1000; // 1 hour
export const LAUNCH_PROGRAM_MANAGER_JOB = 'launch-program-manager-job';
export const LAUNCH_PROGRAM_LOCK_SINGLE_JOB = 'launch-program-lock-single-job';

@Injectable()
export class LaunchProgramScheduler implements OnModuleInit {
  private readonly logger = new Logger(LaunchProgramScheduler.name);

  constructor(
    @InjectQueue('launch-program-lock')
    private readonly queue: Queue,
  ) {}

  async onModuleInit() {
    const existing = await this.queue.getRepeatableJobs();
    for (const job of existing) {
      await this.queue.removeRepeatableByKey(job.key);
    }

    await this.queue.add(
      LAUNCH_PROGRAM_MANAGER_JOB,
      {},
      {
        repeat: { every: LOCK_INTERVAL_MS },
        removeOnComplete: true,
        removeOnFail: 50,
      },
    );

    this.logger.log(
      `Scheduled ${LAUNCH_PROGRAM_MANAGER_JOB} every ${LOCK_INTERVAL_MS / 60_000} min`,
    );
  }
}
