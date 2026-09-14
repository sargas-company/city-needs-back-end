import { getQueueToken } from '@nestjs/bullmq';
import { Test, TestingModule } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { Job } from 'bullmq';

import { ApnsService } from '../../src/apns/apns.service';
import { FirebaseService } from '../../src/firebase/firebase.service';
import { MailService } from '../../src/modules/mail/mail.service';
import {
  NeedCreatedDispatchJobPayload,
  NotificationsProcessor,
} from '../../src/modules/notifications/notifications.processor';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { PrismaService } from '../../src/prisma/prisma.service';

const NEED_ID = 'need-uuid-1';
const CATEGORY_ID = 'cat-uuid-1';
const AUTHOR_USER_ID = 'author-uuid-1';

/**
 * The self-deal rule on the push side: a business owner must never be notified about a need
 * they posted themselves. Everything else in the dispatch is covered elsewhere, so these
 * cases only look at the recipient query.
 */
describe('NotificationsProcessor need-created dispatch', () => {
  let processor: NotificationsProcessor;
  let prisma: {
    $queryRaw: jest.Mock;
    need: { update: jest.Mock };
    business: { count: jest.Mock; aggregate: jest.Mock };
    needNotificationDelivery: { createMany: jest.Mock };
  };
  let queue: { add: jest.Mock };

  const makeJob = (payload: NeedCreatedDispatchJobPayload) =>
    ({ name: 'need-created-dispatch', data: payload }) as Job<NeedCreatedDispatchJobPayload>;

  const basePayload = {
    needId: NEED_ID,
    lat: 51.5074,
    lng: -0.1278,
    categoryId: CATEGORY_ID,
  };

  /**
   * `$queryRaw` is a tagged template, and its arguments still carry nested `Prisma.Sql`
   * fragments that the real client flattens. Re-running the tag does that flattening here,
   * so the assertions see the SQL and the bound parameters the database would get.
   */
  const recipientQuery = () => {
    const [fragments, ...values] = prisma.$queryRaw.mock.calls[0] as [
      TemplateStringsArray,
      ...unknown[],
    ];
    return Prisma.sql(fragments, ...values);
  };

  beforeEach(async () => {
    prisma = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      need: { update: jest.fn().mockResolvedValue({}) },
      // Reached only on the zero-match path, where the no-match reason is narrowed down.
      business: {
        count: jest.fn().mockResolvedValue(0),
        aggregate: jest.fn().mockResolvedValue({ _max: { serviceRadiusKm: null } }),
      },
      needNotificationDelivery: { createMany: jest.fn().mockResolvedValue({ count: 0 }) },
    };
    queue = { add: jest.fn().mockResolvedValue({}) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationsProcessor,
        { provide: PrismaService, useValue: prisma },
        { provide: FirebaseService, useValue: {} },
        { provide: ApnsService, useValue: {} },
        {
          provide: MailService,
          useValue: {
            sendAdminNewNeedAlert: jest.fn().mockResolvedValue(undefined),
            sendAdminNoMatchAlert: jest.fn().mockResolvedValue(undefined),
          },
        },
        { provide: NotificationsService, useValue: { emitCreated: jest.fn() } },
        { provide: getQueueToken('notifications'), useValue: queue },
      ],
    }).compile();

    processor = module.get<NotificationsProcessor>(NotificationsProcessor);
  });

  it('should exclude the need author from the recipient query', async () => {
    await processor.process(makeJob({ ...basePayload, authorUserId: AUTHOR_USER_ID }));

    const query = recipientQuery();
    expect(query.text).toContain('b."ownerUserId" <>');
    expect(query.values).toContain(AUTHOR_USER_ID);
  });

  it('should skip the exclusion for a job queued before the field existed', async () => {
    await processor.process(makeJob(basePayload));

    expect(recipientQuery().text).not.toContain('b."ownerUserId" <>');
  });

  it('should not notify or seed a delivery when the author is the only match', async () => {
    await processor.process(makeJob({ ...basePayload, authorUserId: AUTHOR_USER_ID }));

    expect(prisma.needNotificationDelivery.createMany).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
    // Nobody was reached, so the need keeps waiting: no MATCHED, no matched businesses.
    expect(prisma.need.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ matchedBusinessCount: 0 }),
      }),
    );
    expect(prisma.need.update).not.toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: expect.anything() }),
      }),
    );
  });
});
