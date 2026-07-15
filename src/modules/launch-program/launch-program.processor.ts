import { Processor, WorkerHost } from '@nestjs/bullmq';
import { InjectQueue } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { NotificationType } from '@prisma/client';
import { Job, Queue } from 'bullmq';
import { shouldLock } from 'src/common/utils/launch-program.util';
import { NotificationsService } from 'src/modules/notifications/notifications.service';
import { PrismaService } from 'src/prisma/prisma.service';

import {
  LAUNCH_PROGRAM_MANAGER_JOB,
  LAUNCH_PROGRAM_LOCK_SINGLE_JOB,
} from './launch-program.scheduler';
import { LaunchProgramService } from './launch-program.service';

@Processor('launch-program-lock', { concurrency: 5 })
export class LaunchProgramProcessor extends WorkerHost {
  private readonly logger = new Logger(LaunchProgramProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly launchProgramService: LaunchProgramService,
    private readonly notificationsService: NotificationsService,
    @InjectQueue('launch-program-lock')
    private readonly queue: Queue,
  ) {
    super();
  }

  async process(job: Job): Promise<void> {
    if (job.name === LAUNCH_PROGRAM_MANAGER_JOB) {
      await this.handleManagerJob();
    } else if (job.name === LAUNCH_PROGRAM_LOCK_SINGLE_JOB) {
      await this.handleLockSingleJob(job);
    }
  }

  private async handleManagerJob(): Promise<void> {
    try {
      const settings = await this.launchProgramService.getSettings();
      if (!settings.enabled || !settings.autoTrigger) {
        this.logger.debug('Launch Program lock is disabled or autoTrigger is off');
        return;
      }

      const activeBusinesses = await this.prisma.business.findMany({
        where: { launchProgramStatus: 'ACTIVE' },
        select: { id: true, createdAt: true, activatedAt: true, acceptedOffersCount: true },
      });

      if (activeBusinesses.length === 0) {
        this.logger.debug('No active businesses in launch program found');
        return;
      }

      const now = new Date();
      let jobsCreated = 0;

      for (const business of activeBusinesses) {
        if (shouldLock(business, settings, now)) {
          // Fan-out: create a separate job for each business to be locked
          await this.queue.add(
            LAUNCH_PROGRAM_LOCK_SINGLE_JOB,
            {
              businessId: business.id,
            },
            {
              removeOnComplete: true,
              removeOnFail: 1000,
            },
          );
          jobsCreated++;
        }
      }

      this.logger.log(
        `Manager job: found ${activeBusinesses.length} active businesses, created ${jobsCreated} lock jobs`,
      );
    } catch (error) {
      this.logger.error('Failed to process launch program manager job', error);
      throw error;
    }
  }

  private async handleLockSingleJob(job: Job): Promise<void> {
    const { businessId } = job.data;
    if (!businessId) {
      this.logger.error(`Lock single job ${job.id} missing businessId`);
      return;
    }

    try {
      const settings = await this.launchProgramService.getSettings();
      const business = await this.prisma.business.findUnique({
        where: { id: businessId },
        select: {
          id: true,
          createdAt: true,
          activatedAt: true,
          acceptedOffersCount: true,
          launchProgramStatus: true,
          launchDeadlineNotifiedAt: true,
          ownerUserId: true,
        },
      });

      if (!business || business.launchProgramStatus !== 'ACTIVE') {
        return;
      }

      // Final safety check for active subscription
      const isPaid = await this.prisma.billingSubscription.findFirst({
        where: {
          businessId,
          status: { in: ['ACTIVE', 'TRIALING'] },
        },
      });

      if (isPaid) return;

      // Check for PAST_DUE grace PAID period
      const pastDue = await this.prisma.billingSubscription.findFirst({
        where: { businessId, status: 'PAST_DUE' },
        select: { currentPeriodEndAt: true },
      });

      if (pastDue) {
        const gracePeriodDays = Number(process.env.BILLING_GRACE_PAID_PERIOD_DAYS ?? 3);
        const deadline = new Date(pastDue.currentPeriodEndAt);
        deadline.setDate(deadline.getDate() + gracePeriodDays);
        if (new Date() < deadline) return;
      }

      // Double check shouldLock before committing
      if (!shouldLock(business, settings, new Date())) {
        return;
      }

      const transitioned = await this.launchProgramService.lockBusiness(businessId);

      if (transitioned && !business.launchDeadlineNotifiedAt) {
        try {
          await this.notificationsService.sendToUser({
            userId: business.ownerUserId,
            type: NotificationType.BUSINESS_TRIAL_EXPIRED,
          });

          await this.prisma.business.update({
            where: { id: business.id },
            data: { launchDeadlineNotifiedAt: new Date() },
          });
        } catch (notificationError) {
          this.logger.error(
            `Failed to send expiration notification to business ${businessId}`,
            notificationError,
          );
        }
      }
    } catch (error) {
      this.logger.error(`Failed to lock business ${businessId} in job ${job.id}`, error);
      throw error;
    }
  }
}
