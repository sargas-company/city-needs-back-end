import { NeedStatus, NotificationType } from '@prisma/client';
import { Job } from 'bullmq';

import { NeedFeedbackProcessor } from '../../src/modules/needs/need-feedback.processor';
import { NEED_FEEDBACK_JOB } from '../../src/modules/needs/need-feedback.scheduler';
import {
  REVIEW_PROMPT_INTERVAL_MS,
  REVIEW_PROMPT_MAX,
} from '../../src/modules/needs/need-review-prompt';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { PrismaService } from '../../src/prisma/prisma.service';

const job = { name: NEED_FEEDBACK_JOB } as Job;

const makePrisma = () => ({
  need: {
    findMany: jest.fn().mockResolvedValue([]),
    update: jest.fn(),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  },
  notification: { findMany: jest.fn().mockResolvedValue([]) },
});

const reviewDue = (id: string, userId: string, over: Record<string, unknown> = {}) => ({
  id,
  userId,
  reviewPromptCount: 1,
  reviewPromptLastSentAt: new Date('2026-09-16T10:00:00Z'),
  selectedOffer: { businessId: `biz-of-${id}`, business: { name: `Business ${id}` } },
  ...over,
});

/** The findMany call issued by the review pass (the feedback pass never filters on status). */
const reviewQueryOf = (mock: jest.Mock) =>
  mock.mock.calls.find(([args]) => args.where.status === NeedStatus.COMPLETED)?.[0];

describe('NeedFeedbackProcessor', () => {
  let prisma: ReturnType<typeof makePrisma>;
  let notifications: { sendToUser: jest.Mock };
  let processor: NeedFeedbackProcessor;

  /** Feedback pass returns nothing; review pass returns `rows`. */
  const reviewPassReturns = (rows: unknown[]) =>
    prisma.need.findMany.mockImplementation(({ where }) =>
      Promise.resolve(where.status === NeedStatus.COMPLETED ? rows : []),
    );

  beforeEach(() => {
    prisma = makePrisma();
    notifications = { sendToUser: jest.fn().mockResolvedValue(undefined) };
    processor = new NeedFeedbackProcessor(
      prisma as unknown as PrismaService,
      notifications as unknown as NotificationsService,
    );
    for (const level of ['log', 'debug', 'warn', 'error'] as const) {
      jest.spyOn(processor['logger'], level).mockImplementation();
    }
  });

  it('ignores jobs of other names', async () => {
    await processor.process({ name: 'something-else' } as Job);

    expect(prisma.need.findMany).not.toHaveBeenCalled();
  });

  describe('feedback pass', () => {
    it('skips needs with an accepted offer — they get the review prompt instead', async () => {
      await processor.process(job);

      const feedbackQuery = prisma.need.findMany.mock.calls.find(
        ([args]) => args.where.status === undefined,
      )?.[0];
      expect(feedbackQuery.where.selectedOfferId).toBeNull();
    });
  });

  describe('review reminders', () => {
    it('selects completed, unreviewed, undismissed needs under the cap, including never-prompted ones', async () => {
      const before = Date.now();
      await processor.process(job);

      const { where } = reviewQueryOf(prisma.need.findMany);
      expect(where).toMatchObject({
        status: NeedStatus.COMPLETED,
        selectedOfferId: { not: null },
        review: null,
        reviewDismissedAt: null,
        reviewPromptCount: { lt: REVIEW_PROMPT_MAX },
      });
      expect(where.OR[0]).toEqual({ reviewPromptLastSentAt: null });
      const cutoff = where.OR[1].reviewPromptLastSentAt.lte as Date;
      expect(before - cutoff.getTime()).toBeGreaterThanOrEqual(REVIEW_PROMPT_INTERVAL_MS - 1000);
      expect(before - cutoff.getTime()).toBeLessThanOrEqual(REVIEW_PROMPT_INTERVAL_MS + 1000);
    });

    it('sends one reminder per user — for the earliest need — and claims it before sending', async () => {
      const first = reviewDue('need-1', 'user-1');
      reviewPassReturns([first, reviewDue('need-2', 'user-1'), reviewDue('need-3', 'user-2')]);

      await processor.process(job);

      expect(notifications.sendToUser).toHaveBeenCalledTimes(2);
      expect(notifications.sendToUser).toHaveBeenCalledWith({
        userId: 'user-1',
        type: NotificationType.NEED_REVIEW_REQUEST,
        body: expect.stringContaining('Business need-1'),
        data: { needId: 'need-1', businessId: 'biz-of-need-1' },
      });
      expect(notifications.sendToUser).not.toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ needId: 'need-2' }) }),
      );
      expect(prisma.need.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'need-1',
          reviewPromptCount: first.reviewPromptCount,
          reviewPromptLastSentAt: first.reviewPromptLastSentAt,
        },
        data: { reviewPromptCount: { increment: 1 }, reviewPromptLastSentAt: expect.any(Date) },
      });
    });

    it('skips users who already got a review push within the interval', async () => {
      reviewPassReturns([reviewDue('need-1', 'user-1'), reviewDue('need-2', 'user-2')]);
      prisma.notification.findMany.mockResolvedValue([{ userId: 'user-1' }]);

      await processor.process(job);

      expect(prisma.notification.findMany).toHaveBeenCalledWith({
        where: {
          userId: { in: ['user-1', 'user-2'] },
          type: NotificationType.NEED_REVIEW_REQUEST,
          createdAt: { gte: expect.any(Date) },
        },
        select: { userId: true },
      });
      expect(notifications.sendToUser).toHaveBeenCalledTimes(1);
      expect(notifications.sendToUser.mock.calls[0][0].userId).toBe('user-2');
      // the throttled need keeps its counters and comes back on a later pass
      expect(prisma.need.updateMany).toHaveBeenCalledTimes(1);
    });

    it('does not send when the claim loses a race', async () => {
      reviewPassReturns([reviewDue('need-1', 'user-1')]);
      prisma.need.updateMany.mockResolvedValue({ count: 0 });

      await processor.process(job);

      expect(notifications.sendToUser).not.toHaveBeenCalled();
    });

    it('keeps going when one send fails', async () => {
      reviewPassReturns([reviewDue('need-1', 'user-1'), reviewDue('need-2', 'user-2')]);
      notifications.sendToUser.mockRejectedValueOnce(new Error('boom'));

      await processor.process(job);

      expect(notifications.sendToUser).toHaveBeenCalledTimes(2);
    });

    it('does nothing when no need is due', async () => {
      await processor.process(job);

      expect(prisma.notification.findMany).not.toHaveBeenCalled();
      expect(notifications.sendToUser).not.toHaveBeenCalled();
    });

    it('still runs when the feedback pass fails, then fails the job', async () => {
      prisma.need.findMany.mockImplementation(({ where }) =>
        where.status === NeedStatus.COMPLETED
          ? Promise.resolve([reviewDue('need-1', 'user-1')])
          : Promise.reject(new Error('db down')),
      );

      await expect(processor.process(job)).rejects.toThrow('db down');
      expect(notifications.sendToUser).toHaveBeenCalledTimes(1);
    });
  });
});
