import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { NotificationType } from '@prisma/client';
import { Job } from 'bullmq';
import { NotificationsService } from 'src/modules/notifications/notifications.service';
import { PrismaService } from 'src/prisma/prisma.service';

import { NEED_FEEDBACK_JOB } from './need-feedback.scheduler';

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
}
