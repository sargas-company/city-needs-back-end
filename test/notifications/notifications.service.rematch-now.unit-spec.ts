import { EventEmitter2 } from '@nestjs/event-emitter';
import { Queue } from 'bullmq';

import {
  NEED_REFRESH_MATCH_COUNTERS_JOB,
  NEED_REMATCH_BUSINESS_JOB,
  NEED_SERVICE_MATCH_PUSH_JOB,
} from '../../src/modules/notifications/need-matching.jobs';
import { NeedMatchingService } from '../../src/modules/notifications/need-matching.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { PrismaService } from '../../src/prisma/prisma.service';

const MATCH_RESULT = {
  businessId: 'business-1',
  ownerUserId: 'owner-1',
  needIdsToNotify: ['need-new', 'need-older'],
  changedNeedIds: ['need-new', 'need-older', 'need-lost'],
};

const makeHarness = () => {
  const queue = { add: jest.fn().mockResolvedValue({ id: 'job-1' }) };
  const needMatching = {
    matchBusiness: jest.fn().mockResolvedValue(MATCH_RESULT),
    refreshMatchCounters: jest.fn().mockResolvedValue(true),
  };

  const service = new NotificationsService(
    {} as PrismaService,
    { emit: jest.fn() } as unknown as EventEmitter2,
    queue as unknown as Queue<Record<string, unknown>>,
    needMatching as unknown as NeedMatchingService,
  );

  const jobs = () =>
    (queue.add.mock.calls as [string, unknown][]).map(([name, data]) => ({ name, data }));

  return { service, queue, needMatching, jobs };
};

describe('NotificationsService.rematchBusinessNow', () => {
  it('matches inside the request with a short lock wait, then queues only the pushes', async () => {
    const { service, needMatching, jobs } = makeHarness();

    await service.rematchBusinessNow('business-1', { notifyNewMatches: true });

    expect(needMatching.matchBusiness).toHaveBeenCalledWith(
      'business-1',
      { notifyNewMatches: true },
      { maxWait: 2_000 },
    );
    expect(needMatching.refreshMatchCounters).toHaveBeenCalledWith(MATCH_RESULT.changedNeedIds, {
      strict: true,
    });
    expect(jobs()).toEqual([
      {
        name: NEED_SERVICE_MATCH_PUSH_JOB,
        data: {
          businessId: 'business-1',
          ownerUserId: 'owner-1',
          needIds: ['need-new', 'need-older'],
        },
      },
    ]);
  });

  it('queues the pushes before refreshing the counters', async () => {
    const { service, queue, needMatching } = makeHarness();
    const order: string[] = [];
    queue.add.mockImplementation((name: string) => {
      order.push(name);
      return Promise.resolve({});
    });
    needMatching.refreshMatchCounters.mockImplementation(() => {
      order.push('refresh');
      return Promise.resolve(true);
    });

    await service.rematchBusinessNow('business-1', { notifyNewMatches: true });

    expect(order).toEqual([NEED_SERVICE_MATCH_PUSH_JOB, 'refresh']);
  });

  it('queues nothing when the rematch reserved no pushes', async () => {
    const { service, needMatching, jobs } = makeHarness();
    needMatching.matchBusiness.mockResolvedValue({ ...MATCH_RESULT, needIdsToNotify: [] });

    await service.rematchBusinessNow('business-1', { notifyNewMatches: false });

    expect(jobs()).toEqual([]);
  });

  it('does nothing more for a business that cannot match', async () => {
    const { service, needMatching, jobs } = makeHarness();
    needMatching.matchBusiness.mockResolvedValue(null);

    await service.rematchBusinessNow('business-1', { notifyNewMatches: true });

    expect(needMatching.refreshMatchCounters).not.toHaveBeenCalled();
    expect(jobs()).toEqual([]);
  });

  it('queues the whole rematch, with the same flag, when matching fails in the request', async () => {
    const { service, needMatching, jobs } = makeHarness();
    needMatching.matchBusiness.mockRejectedValue(
      new Error('Unable to start a transaction in the given time'),
    );

    await expect(
      service.rematchBusinessNow('business-1', { notifyNewMatches: true }),
    ).resolves.toBeUndefined();

    expect(needMatching.refreshMatchCounters).not.toHaveBeenCalled();
    expect(jobs()).toEqual([
      {
        name: NEED_REMATCH_BUSINESS_JOB,
        data: { businessId: 'business-1', notifyNewMatches: true, notifyCategoryMatches: false },
      },
    ]);
  });

  it('keeps the category-change flag on the queued fallback', async () => {
    const { service, needMatching, jobs } = makeHarness();
    needMatching.matchBusiness.mockRejectedValue(
      new Error('Unable to start a transaction in the given time'),
    );

    await service.rematchBusinessNow('business-1', {
      notifyNewMatches: true,
      notifyCategoryMatches: true,
    });

    expect(jobs()).toEqual([
      {
        name: NEED_REMATCH_BUSINESS_JOB,
        data: { businessId: 'business-1', notifyNewMatches: true, notifyCategoryMatches: true },
      },
    ]);
  });

  it('queues only a counter refresh when the refresh fails after the commit', async () => {
    const { service, needMatching, jobs } = makeHarness();
    needMatching.refreshMatchCounters.mockResolvedValue(false);

    await service.rematchBusinessNow('business-1', { notifyNewMatches: true });

    expect(jobs().map((job) => job.name)).toEqual([
      NEED_SERVICE_MATCH_PUSH_JOB,
      NEED_REFRESH_MATCH_COUNTERS_JOB,
    ]);
    expect(jobs()[1].data).toEqual({ needIds: MATCH_RESULT.changedNeedIds });
    expect(jobs().map((job) => job.name)).not.toContain(NEED_REMATCH_BUSINESS_JOB);
  });

  it('does not fail the request when the queue is down', async () => {
    const { service, queue, needMatching } = makeHarness();
    needMatching.matchBusiness.mockRejectedValue(new Error('db down'));
    queue.add.mockRejectedValue(new Error('redis down'));

    await expect(
      service.rematchBusinessNow('business-1', { notifyNewMatches: true }),
    ).resolves.toBeUndefined();
  });
});
