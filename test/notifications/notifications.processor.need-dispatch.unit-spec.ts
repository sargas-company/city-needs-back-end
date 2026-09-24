import { getQueueToken } from '@nestjs/bullmq';
import { Test, TestingModule } from '@nestjs/testing';
import { NeedNotificationSource, Prisma } from '@prisma/client';
import { Job } from 'bullmq';

import { ApnsService } from '../../src/apns/apns.service';
import { FirebaseService } from '../../src/firebase/firebase.service';
import { MailService } from '../../src/modules/mail/mail.service';
import { NeedMatchingService } from '../../src/modules/notifications/need-matching.service';
import {
  NeedCreatedDispatchJobPayload,
  NotificationsProcessor,
} from '../../src/modules/notifications/notifications.processor';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { SearchTermsService } from '../../src/modules/search-terms/search-terms.service';
import { ServiceRelationsService } from '../../src/modules/service-relations/service-relations.service';
import { PrismaService } from '../../src/prisma/prisma.service';

const NEED_ID = 'need-uuid-1';
const CATEGORY_ID = 'cat-uuid-1';
const AUTHOR_USER_ID = 'author-uuid-1';
const DESCRIPTION = 'Need a basement renovation before winter';

/**
 * The recipient query: who a new need reaches. Everything after it in the dispatch is covered
 * elsewhere.
 */
describe('NotificationsProcessor need-created dispatch', () => {
  let processor: NotificationsProcessor;
  let prisma: {
    $queryRaw: jest.Mock;
    need: { update: jest.Mock; findUnique: jest.Mock };
    business: { count: jest.Mock; aggregate: jest.Mock };
    needNotificationDelivery: { createMany: jest.Mock };
    needBusinessMatch: { createMany: jest.Mock };
    $executeRaw: jest.Mock;
  };
  let queue: { add: jest.Mock };
  let serviceRelations: { getRelatedTerms: jest.Mock };
  let searchTerms: { getActiveTerms: jest.Mock };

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
      need: {
        update: jest.fn().mockResolvedValue({}),
        findUnique: jest.fn().mockResolvedValue({ description: DESCRIPTION }),
      },
      // Reached only on the zero-match path, where the no-match reason is narrowed down.
      business: {
        count: jest.fn().mockResolvedValue(0),
        aggregate: jest.fn().mockResolvedValue({ _max: { serviceRadiusKm: null } }),
      },
      needNotificationDelivery: { createMany: jest.fn().mockResolvedValue({ count: 0 }) },
      needBusinessMatch: { createMany: jest.fn().mockResolvedValue({ count: 0 }) },
      $executeRaw: jest.fn().mockResolvedValue(0),
    };
    queue = { add: jest.fn().mockResolvedValue({}) };
    // An empty dictionary unless a case says otherwise.
    serviceRelations = { getRelatedTerms: jest.fn().mockResolvedValue([]) };
    searchTerms = { getActiveTerms: jest.fn().mockResolvedValue(['services']) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationsProcessor,
        NeedMatchingService,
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
        { provide: ServiceRelationsService, useValue: serviceRelations },
        { provide: SearchTermsService, useValue: searchTerms },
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

  it('narrows the no-match reason over every business that offers the category, subcategories included', async () => {
    await processor.process(makeJob(basePayload));

    // A section-level need sits on a category no business is attached to directly, so counting
    // on `Business.categoryId` would always answer NO_BUSINESS_IN_CATEGORY.
    const offersCategory = {
      businessCategories: {
        some: { category: { OR: [{ id: CATEGORY_ID }, { parentId: CATEGORY_ID }] } },
      },
    };
    expect(prisma.business.count).toHaveBeenCalledWith({ where: offersCategory });
    expect(prisma.business.aggregate).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining(offersCategory) }),
    );
    expect(prisma.business.count).not.toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ categoryId: CATEGORY_ID }) }),
    );
  });

  describe('related services', () => {
    it('matches on the category alone while the dictionary does not cover the description', async () => {
      await processor.process(makeJob(basePayload));

      expect(serviceRelations.getRelatedTerms).toHaveBeenCalledWith(DESCRIPTION);

      const query = recipientQuery();
      expect(query.text).toContain('FROM business_categories bc');
      expect(query.text).not.toContain('business_services');
      expect(query.values).toContain(CATEGORY_ID);
      // Nothing to match under generic terms, so they are not even read.
      expect(searchTerms.getActiveTerms).not.toHaveBeenCalled();
    });

    it('also reaches businesses found by the related terms of the description', async () => {
      serviceRelations.getRelatedTerms.mockResolvedValue(['basement finishing', 'drywall']);

      await processor.process(makeJob({ ...basePayload, authorUserId: AUTHOR_USER_ID }));

      const query = recipientQuery();
      const text = query.text.replace(/\s+/g, ' ');

      // Category OR the terms, with status, author and service area still applied to both.
      expect(text).toMatch(/WHERE \(EXISTS \( SELECT 1 FROM business_categories bc .*?\) OR \(/);
      expect(text).toContain("AND b.status = 'ACTIVE'");
      expect(text).toContain('b."ownerUserId" <>');
      expect(query.values).toEqual(
        expect.arrayContaining([
          CATEGORY_ID,
          AUTHOR_USER_ID,
          '%basement%',
          '%finishing%',
          '%drywall%',
        ]),
      );
    });

    it('matches related terms under the generic search terms, like search does', async () => {
      serviceRelations.getRelatedTerms.mockResolvedValue(['cleaning services']);

      await processor.process(makeJob(basePayload));

      expect(searchTerms.getActiveTerms).toHaveBeenCalledTimes(1);
      const { values } = recipientQuery();
      expect(values).toContain('%cleaning%');
      expect(values).not.toContain('%services%');
    });

    it('falls back to the category for a need whose row is gone', async () => {
      prisma.need.findUnique.mockResolvedValue(null);

      await processor.process(makeJob(basePayload));

      expect(serviceRelations.getRelatedTerms).toHaveBeenCalledWith('');
      expect(recipientQuery().text).not.toContain('business_services');
    });

    it('counts a business matched through related terms as matched', async () => {
      serviceRelations.getRelatedTerms.mockResolvedValue(['drywall']);
      prisma.$queryRaw.mockResolvedValue([
        { businessId: 'biz-category', ownerUserId: 'owner-1', maxRadiusKm: 20 },
        { businessId: 'biz-related', ownerUserId: 'owner-2', maxRadiusKm: 20 },
      ]);

      await processor.process(makeJob(basePayload));

      expect(prisma.need.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ matchedBusinessCount: 2 }),
        }),
      );
      expect(prisma.needNotificationDelivery.createMany).toHaveBeenCalledWith({
        data: [
          {
            needId: NEED_ID,
            businessId: 'biz-category',
            source: NeedNotificationSource.NEED_CREATED,
          },
          {
            needId: NEED_ID,
            businessId: 'biz-related',
            source: NeedNotificationSource.NEED_CREATED,
          },
        ],
        skipDuplicates: true,
      });
    });
  });

  describe('business matches', () => {
    const twoRecipients = [
      { businessId: 'biz-category', ownerUserId: 'owner-1', maxRadiusKm: 20 },
      { businessId: 'biz-related', ownerUserId: 'owner-2', maxRadiusKm: 20 },
    ];

    it('records every matched business, and the cross-category ones in the exposure history', async () => {
      prisma.$queryRaw.mockResolvedValue(twoRecipients);

      await processor.process(makeJob(basePayload));

      const expected = {
        data: [
          { needId: NEED_ID, businessId: 'biz-category' },
          { needId: NEED_ID, businessId: 'biz-related' },
        ],
        skipDuplicates: true,
      };
      expect(prisma.needBusinessMatch.createMany).toHaveBeenCalledWith(expected);

      // The history keeps only the cross-category pairs; the insert filters them itself.
      const [strings, ...values] = prisma.$executeRaw.mock.calls[0] as [string[], ...unknown[]];
      const insert = Prisma.sql(strings, ...values);
      expect(insert.text).toContain('INSERT INTO need_business_exposures');
      expect(insert.text).toContain('n."categoryId" <> b."categoryId"');
      expect(insert.values).toEqual([NEED_ID, 'biz-category', NEED_ID, 'biz-related']);
    });

    it('records nothing when nothing matched', async () => {
      await processor.process(makeJob(basePayload));

      expect(prisma.needBusinessMatch.createMany).not.toHaveBeenCalled();
    });

    it('still notifies when the matches cannot be recorded', async () => {
      prisma.$queryRaw.mockResolvedValue(twoRecipients);
      prisma.needBusinessMatch.createMany.mockRejectedValue(new Error('db hiccup'));

      await processor.process(makeJob(basePayload));

      expect(prisma.needNotificationDelivery.createMany).toHaveBeenCalled();
      expect(queue.add).toHaveBeenCalledWith(
        'need-created-batch',
        expect.objectContaining({ needId: NEED_ID }),
        expect.anything(),
      );
    });
  });
});
