import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { NeedStatus, NotificationType } from '@prisma/client';
import { Job } from 'bullmq';
import { NotificationsService } from 'src/modules/notifications/notifications.service';
import { PrismaService } from 'src/prisma/prisma.service';

import { NEED_FEEDBACK_JOB } from './need-feedback.scheduler';
import {
  REVIEW_PROMPT_INTERVAL_MS,
  REVIEW_PROMPT_MAX,
  reviewRequestBody,
} from './need-review-prompt';

const REVIEW_REMINDER_BATCH = 200;

@Processor('need-feedback')
export class NeedFeedbackProcessor extends WorkerHost {
  private readonly logger = new Logger(NeedFeedbackProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
  ) {
    super();
  }

  async process(job: Job): Promise<void> {
    if (job.name !== NEED_FEEDBACK_JOB) return;

    // Two independent passes: a failure in one must not starve the other.
    const results = await Promise.allSettled([
      this.sendFeedbackPrompts(),
      this.sendReviewReminders(),
    ]);
    const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failed) throw failed.reason;
  }

  private async sendFeedbackPrompts(): Promise<void> {
    try {
      const now = Date.now();
      const twentyFourHoursAgo = new Date(now - 24 * 60 * 60 * 1000);
      const fortyEightHoursAgo = new Date(now - 48 * 60 * 60 * 1000);

      // Find needs created 24-48 hours ago that haven't received a feedback prompt yet and don't have feedback submitted
      const needsToPrompt = await this.prisma.need.findMany({
        where: {
          createdAt: {
            lte: twentyFourHoursAgo,
            gte: fortyEightHoursAgo,
          },
          feedbackPromptSentAt: null,
          feedback: null,
          // A need with an accepted offer gets the review prompt instead — never both pushes.
          selectedOfferId: null,
        },
        select: {
          id: true,
          userId: true,
          _count: {
            select: { offers: true },
          },
        },
      });

      if (needsToPrompt.length === 0) {
        this.logger.debug('No needs pending feedback prompt');
        return;
      }

      this.logger.log(`Found ${needsToPrompt.length} needs to prompt for feedback`);

      for (const need of needsToPrompt) {
        try {
          const hasOffers = need._count.offers > 0;
          const title = hasOffers
            ? 'How did it go with your request?'
            : 'No responses yet for your request?';
          const body = hasOffers
            ? 'Tell us if you were contacted or hired a business for your need.'
            : 'Tell us if businesses contacted you directly or if you still need help.';

          await this.notificationsService.sendToUser({
            userId: need.userId,
            type: NotificationType.NEED_FEEDBACK_REQUEST,
            title,
            body,
            data: { needId: need.id },
          });

          await this.prisma.need.update({
            where: { id: need.id },
            data: { feedbackPromptSentAt: new Date() },
          });
        } catch (err) {
          this.logger.warn(`Failed to send feedback prompt for need ${need.id}: ${String(err)}`);
        }
      }

      this.logger.log(`Dispatched feedback requests for ${needsToPrompt.length} needs`);
    } catch (error) {
      this.logger.error('Failed to process need feedback prompts', error);
      throw error;
    }
  }

  /**
   * Reminders to review the accepted business of a completed need. The prompt sent on
   * completion counts towards REVIEW_PROMPT_MAX; a need that was auto-completed by the
   * expiration cron has no prompt yet (reviewPromptLastSentAt is null) and gets its first
   * one here.
   */
  private async sendReviewReminders(): Promise<void> {
    try {
      const now = Date.now();
      const intervalAgo = new Date(now - REVIEW_PROMPT_INTERVAL_MS);

      const due = await this.prisma.need.findMany({
        where: {
          status: NeedStatus.COMPLETED,
          selectedOfferId: { not: null },
          review: null,
          reviewDismissedAt: null,
          reviewPromptCount: { lt: REVIEW_PROMPT_MAX },
          OR: [{ reviewPromptLastSentAt: null }, { reviewPromptLastSentAt: { lte: intervalAgo } }],
        },
        select: {
          id: true,
          userId: true,
          reviewPromptCount: true,
          reviewPromptLastSentAt: true,
          selectedOffer: { select: { businessId: true, business: { select: { name: true } } } },
        },
        orderBy: [{ closedAt: 'asc' }, { id: 'asc' }],
        take: REVIEW_REMINDER_BATCH,
      });

      if (due.length === 0) {
        this.logger.debug('No needs pending review reminder');
        return;
      }

      // The conditions above are per need: a user with five unreviewed needs would get five
      // pushes in one pass. Throttle per user — the earliest need only, and at most one review
      // push per interval no matter how many needs they have. Needs skipped here keep their
      // counters and come back on a later pass.
      const earliestPerUser = new Map<string, (typeof due)[number]>();
      for (const need of due) {
        if (!earliestPerUser.has(need.userId)) earliestPerUser.set(need.userId, need);
      }

      const recentlyNotified = await this.prisma.notification.findMany({
        where: {
          userId: { in: [...earliestPerUser.keys()] },
          type: NotificationType.NEED_REVIEW_REQUEST,
          createdAt: { gte: intervalAgo },
        },
        select: { userId: true },
      });
      const skip = new Set(recentlyNotified.map((n) => n.userId));
      const toSend = [...earliestPerUser.values()].filter((n) => !skip.has(n.userId));

      let sent = 0;
      for (const need of toSend) {
        const offer = need.selectedOffer;
        if (!offer) continue;
        try {
          // Claim before sending, conditioned on what was read: a concurrent completion push or
          // an overlapping run that already took this prompt makes the claim a no-op.
          const claimed = await this.prisma.need.updateMany({
            where: {
              id: need.id,
              reviewPromptCount: need.reviewPromptCount,
              reviewPromptLastSentAt: need.reviewPromptLastSentAt,
            },
            data: { reviewPromptCount: { increment: 1 }, reviewPromptLastSentAt: new Date() },
          });
          if (claimed.count === 0) continue;

          await this.notificationsService.sendToUser({
            userId: need.userId,
            type: NotificationType.NEED_REVIEW_REQUEST,
            body: reviewRequestBody(offer.business.name),
            data: { needId: need.id, businessId: offer.businessId },
          });
          sent++;
        } catch (err) {
          this.logger.warn(`Failed to send review reminder for need ${need.id}: ${String(err)}`);
        }
      }

      this.logger.log(`Dispatched review reminders for ${sent} needs`);
    } catch (error) {
      this.logger.error('Failed to process need review reminders', error);
      throw error;
    }
  }
}
