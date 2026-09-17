import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { NeedStatus, OfferStatus, Prisma } from '@prisma/client';
import { Job } from 'bullmq';
import { PrismaService } from 'src/prisma/prisma.service';

import { NEED_EXPIRATION_JOB } from './need-expiration.scheduler';
import { NEED_ACTIVE_STATUSES, NEED_AUTO_COMPLETE_DAYS } from './need-status.constants';

@Processor('need-expiration')
export class NeedExpirationProcessor extends WorkerHost {
  private readonly logger = new Logger(NeedExpirationProcessor.name);

  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async process(job: Job): Promise<void> {
    if (job.name !== NEED_EXPIRATION_JOB) return;

    // Both blocks run on every tick and fail independently: a broken auto-complete
    // must not stop needs from expiring, and vice versa.
    const failures: unknown[] = [];

    try {
      await this.expireOverdueNeeds();
    } catch (error) {
      failures.push(error);
      this.logger.error('Failed to process expired needs', error);
    }

    try {
      await this.autoCompleteStaleNeeds();
    } catch (error) {
      failures.push(error);
      this.logger.error('Failed to auto-complete stale in-progress needs', error);
    }

    // After the expiry above, so the needs it just closed are swept on the same tick.
    try {
      await this.deleteMatchesOfInactiveNeeds();
    } catch (error) {
      failures.push(error);
      this.logger.error('Failed to delete business matches of inactive needs', error);
    }

    if (failures.length > 0) throw failures[0];
  }

  private async expireOverdueNeeds(): Promise<void> {
    const expiredNeeds = await this.prisma.need.findMany({
      where: { status: { in: NEED_ACTIVE_STATUSES }, expiresAt: { lt: new Date() } },
      select: { id: true },
    });

    if (expiredNeeds.length === 0) {
      this.logger.debug('No expired needs found');
      return;
    }

    const needIds = expiredNeeds.map((n) => n.id);

    await this.prisma.$transaction([
      this.prisma.offer.updateMany({
        where: { needId: { in: needIds }, status: OfferStatus.ACTIVE },
        data: { status: OfferStatus.EXPIRED },
      }),
      this.prisma.need.updateMany({
        where: { id: { in: needIds }, status: { in: NEED_ACTIVE_STATUSES } },
        // Straight from an active status, so this is the first and only close.
        data: { status: NeedStatus.EXPIRED, closedAt: new Date() },
      }),
    ]);

    this.logger.log(`Expired ${expiredNeeds.length} needs and their active offers`);
  }

  /**
   * Business matches only exist for the marketplace feed, and the feed shows active, unexpired
   * needs only. Once a need is neither its rows are dead weight, and deleting them is what keeps
   * the table at about one day of needs instead of growing with the whole history.
   *
   * `expiresAt` is checked alongside the status because this very cron is what moves an overdue
   * need to EXPIRED; a tick that failed to do so must not leave its rows behind.
   */
  private async deleteMatchesOfInactiveNeeds(): Promise<void> {
    const deleted = await this.prisma.$executeRaw`
      DELETE FROM need_business_matches m
       USING needs n
       WHERE n.id = m."needId"
         AND (
           n.status::text NOT IN (${Prisma.join(NEED_ACTIVE_STATUSES)})
           OR n."expiresAt" <= NOW()
         )
    `;

    if (deleted > 0) {
      this.logger.log(`Deleted ${deleted} business match(es) of inactive needs`);
    }
  }

  /**
   * Needs whose offer was accepted but which nobody ever confirmed. Raw SQL for the
   * COALESCE: needs created before `inProgressAt` existed fall back to `updatedAt`.
   */
  private async autoCompleteStaleNeeds(): Promise<void> {
    const cutoff = new Date(Date.now() - NEED_AUTO_COMPLETE_DAYS * 24 * 60 * 60 * 1000);

    const completed = await this.prisma.$executeRaw`
      UPDATE needs
      SET status = 'COMPLETED',
          -- These needs left the active statuses days ago, when their offer was accepted.
          -- NOW() would be a lie; the same COALESCE the cutoff uses names the real moment.
          "closedAt" = COALESCE("closedAt", "inProgressAt", "updatedAt"),
          "updatedAt" = NOW()
      WHERE status = 'IN_PROGRESS'
        AND COALESCE("inProgressAt", "updatedAt") < ${cutoff}
    `;

    if (completed > 0) {
      this.logger.log(
        `Auto-completed ${completed} needs stuck in progress for over ${NEED_AUTO_COMPLETE_DAYS} days`,
      );
    } else {
      this.logger.debug('No stale in-progress needs found');
    }
  }
}
