import { BusinessStatus, NotificationType, Prisma, ServiceAreaType } from '@prisma/client';
import { Job } from 'bullmq';

import { ApnsService } from '../../src/apns/apns.service';
import { FirebaseService } from '../../src/firebase/firebase.service';
import { MailService } from '../../src/modules/mail/mail.service';
import {
  NEED_REFRESH_MATCH_COUNTERS_JOB,
  NEED_REMATCH_BUSINESS_JOB,
  NEED_SERVICE_MATCH_PUSH_JOB,
  type NeedRefreshMatchCountersJobPayload,
  type NeedRematchBusinessJobPayload,
  type NeedServiceMatchPushJobPayload,
} from '../../src/modules/notifications/need-matching.jobs';
import { NeedMatchingService } from '../../src/modules/notifications/need-matching.service';
import {
  NotificationsProcessor,
  SERVICE_AREA_PUSH_CAP,
  type NeedCreatedBatchJobPayload,
  type ServiceAreaExpandedDispatchJobPayload,
} from '../../src/modules/notifications/notifications.processor';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { SearchTermsService } from '../../src/modules/search-terms/search-terms.service';
import { ServiceRelationsService } from '../../src/modules/service-relations/service-relations.service';
import { PrismaService } from '../../src/prisma/prisma.service';

/** A nested `Prisma.Sql` fragment's text with `?` placeholders, or `?` for a bound value. */
const sqlText = (value: unknown): string =>
  typeof value === 'object' && value !== null && 'strings' in value
    ? (value as { strings: string[] }).strings.join('?')
    : '?';

interface BusinessRow {
  id: string;
  ownerUserId: string;
  categoryId: string;
  status: BusinessStatus;
  serviceAreaType: ServiceAreaType;
  serviceRadiusKm: number;
  location: { lat: number; lng: number } | null;
}

const BUSINESS: BusinessRow = {
  id: 'business-1',
  ownerUserId: 'owner-1',
  categoryId: 'category-1',
  status: BusinessStatus.ACTIVE,
  serviceAreaType: ServiceAreaType.RADIUS,
  serviceRadiusKm: 50,
  location: { lat: 52.13, lng: -106.67 },
};

interface CandidateNeed {
  id: string;
  categoryId: string;
  description: string;
  createdAt: Date;
}

const T0 = Date.parse('2026-09-13T11:00:00.000Z');

/** Needs in the business's own category, newest first. The description is the need id. */
const makeNeeds = (count: number): CandidateNeed[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `need-${i + 1}`,
    categoryId: BUSINESS.categoryId,
    description: `need-${i + 1}`,
    createdAt: new Date(T0 - i * 60_000),
  }));

const otherCategoryNeed = (id: string, minutesAgo = 0): CandidateNeed => ({
  id,
  categoryId: 'category-other',
  description: id,
  createdAt: new Date(T0 - minutesAgo * 60_000),
});

const isOfferedQuery = (strings: readonly string[]) => strings.join('?').includes('ARRAY[');

/** The `$executeRaw` calls that refresh match counters, leaving out the exposure insert. */
const counterUpdates = (mock: jest.Mock) =>
  (mock.mock.calls as [readonly string[], ...unknown[]][]).filter(([strings]) =>
    strings.join('?').includes('UPDATE needs'),
  );
const exposureInserts = (mock: jest.Mock) =>
  (mock.mock.calls as [readonly string[], ...unknown[]][]).filter(([strings]) =>
    strings.join('?').includes('INSERT INTO need_business_exposures'),
  );

const makeHarness = (
  business: BusinessRow | null,
  needs: CandidateNeed[],
  overrides: {
    deliveryCreate?: jest.Mock;
    /** Description -> the related terms it resolves to. Unlisted descriptions get none. */
    relatedTerms?: Record<string, string[]>;
    /**
     * What the business row answers for each distinct term list, in the order the backfill
     * asks — the result of the `ARRAY[...]` query. Defaults to "matches none".
     */
    offered?: boolean[];
    /** The business's `business_categories` rows. Defaults to its primary category alone. */
    businessCategories?: { categoryId: string; parentId: string | null }[];
  } = {},
) => {
  const deliveryCreate = overrides.deliveryCreate ?? jest.fn().mockResolvedValue({});
  const relatedTerms = overrides.relatedTerms ?? {};
  const resolve = (description: string) => relatedTerms[description] ?? [];

  const prisma = {
    business: { findUnique: jest.fn().mockResolvedValue(business) },
    businessCategory: {
      findMany: jest
        .fn()
        .mockResolvedValue(
          (
            overrides.businessCategories ??
            (business ? [{ categoryId: business.categoryId, parentId: null }] : [])
          ).map(({ categoryId, parentId }) => ({ categoryId, category: { parentId } })),
        ),
    },
    // The backfill's candidate SELECT, and the "does this business offer these terms" query.
    $queryRaw: jest
      .fn()
      .mockImplementation((strings: readonly string[]) =>
        Promise.resolve(isOfferedQuery(strings) ? [{ matches: overrides.offered ?? [] }] : needs),
      ),
    $executeRaw: jest.fn().mockResolvedValue(needs.length),
    needNotificationDelivery: { create: deliveryCreate, updateMany: jest.fn() },
    needBusinessMatch: { createMany: jest.fn().mockResolvedValue({ count: 0 }) },
    notification: { create: jest.fn().mockResolvedValue({ id: 'notif-1' }), count: jest.fn() },
    // No devices: `sendPush` bails with NO_DEVICE, which still exercises the whole
    // notify-and-record path without standing up APNS or FCM.
    device: { findMany: jest.fn().mockResolvedValue([]) },
    // The description is the need id, so the term lookups below can resolve by it.
    need: {
      findMany: jest
        .fn()
        .mockImplementation(({ where }: { where: { id: { in: string[] } } }) =>
          Promise.resolve(where.id.in.map((id) => ({ id, description: id }))),
        ),
    },
  };

  const serviceRelations = {
    getRelatedTerms: jest
      .fn()
      .mockImplementation((description: string) => Promise.resolve(resolve(description))),
    loadRelatedTermsResolver: jest.fn().mockResolvedValue(resolve),
  };
  const searchTerms = {
    getActiveTerms: jest.fn().mockResolvedValue(['services']),
    loadActiveTerms: jest.fn().mockResolvedValue(['services']),
  };

  const processor = new NotificationsProcessor(
    prisma as unknown as PrismaService,
    {} as FirebaseService,
    { isConfigured: () => false } as unknown as ApnsService,
    {} as MailService,
    { emitCreated: jest.fn() } as unknown as NotificationsService,
    new NeedMatchingService(
      prisma as unknown as PrismaService,
      serviceRelations as unknown as ServiceRelationsService,
      searchTerms as unknown as SearchTermsService,
    ),
    { add: jest.fn() } as never,
  );

  return { processor, prisma, deliveryCreate, searchTerms, serviceRelations };
};

/**
 * Every bound value in a tagged-template call, including the ones nested inside the
 * `Prisma.Sql` fragments the query is assembled from.
 */
const boundValues = (args: unknown[]): unknown[] =>
  args.flatMap((arg) => {
    // Structural rather than `instanceof Prisma.Sql`: the generated client exports `Sql` as a
    // type only, so there is no constructor to test against at runtime.
    if (typeof arg === 'object' && arg !== null && 'values' in arg && 'strings' in arg) {
      return boundValues((arg as { values: unknown[] }).values);
    }

    return Array.isArray(arg) ? [] : [arg];
  });

const CHANGED_AT = '2026-09-13T12:00:00.000Z';

const run = (
  processor: NotificationsProcessor,
  businessId = 'business-1',
  changedAt = CHANGED_AT,
) =>
  processor.process({
    name: 'service-area-expanded-dispatch',
    data: { businessId, changedAt } satisfies ServiceAreaExpandedDispatchJobPayload,
  } as Job<ServiceAreaExpandedDispatchJobPayload>);

describe('NotificationsProcessor — service area backfill', () => {
  it('sends nothing for a business that is not ACTIVE', async () => {
    const { processor, prisma } = makeHarness(
      { ...BUSINESS, status: BusinessStatus.SUSPENDED },
      makeNeeds(3),
    );

    await run(processor);

    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    expect(prisma.notification.create).not.toHaveBeenCalled();
  });

  it('sends nothing for a business with no location', async () => {
    const { processor, prisma } = makeHarness({ ...BUSINESS, location: null }, makeNeeds(3));

    await run(processor);

    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    expect(prisma.notification.create).not.toHaveBeenCalled();
  });

  it('asks only for what the widening brought into reach, not for the whole new area', async () => {
    const { processor, prisma } = makeHarness(BUSINESS, makeNeeds(1));

    await run(processor);

    const [sql, ...args] = prisma.$queryRaw.mock.calls[0] as [string[], ...unknown[]];
    const text = sql.join('?');

    // The past has to reach the query, bounded by the moment of this change. Without it the
    // filter falls back to "no delivery row yet", which for a business that has never been
    // notified — a newly created one — means every need already sitting in its marketplace
    // looks newly reachable.
    expect(text).toContain('business_service_area_history');
    expect(text).toContain('need_notification_deliveries');
    expect(boundValues(args)).toContainEqual(new Date(CHANGED_AT));
  });

  it('sends nothing, and refreshes no counters, when nothing new is reachable', async () => {
    const { processor, prisma } = makeHarness(BUSINESS, []);

    await run(processor);

    expect(prisma.$executeRaw).not.toHaveBeenCalled();
    expect(prisma.notification.create).not.toHaveBeenCalled();
  });

  it('notifies every need when the count sits under the cap', async () => {
    const { processor, prisma, deliveryCreate } = makeHarness(BUSINESS, makeNeeds(3));

    await run(processor);

    expect(deliveryCreate).toHaveBeenCalledTimes(3);
    expect(prisma.notification.create).toHaveBeenCalledTimes(3);
    expect(prisma.notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: 'owner-1',
          type: NotificationType.NEED_CREATED_NEARBY,
          data: { needId: 'need-1' },
        }),
      }),
    );
  });

  it('caps the pushes but still refreshes the counters of every reachable need', async () => {
    const total = SERVICE_AREA_PUSH_CAP + 7;
    const { processor, prisma, deliveryCreate } = makeHarness(BUSINESS, makeNeeds(total));

    await run(processor);

    expect(deliveryCreate).toHaveBeenCalledTimes(SERVICE_AREA_PUSH_CAP);
    expect(prisma.notification.create).toHaveBeenCalledTimes(SERVICE_AREA_PUSH_CAP);

    // The counter refresh is the half that must not be capped: a need the business now reaches
    // counts as matched whether or not a push fitted.
    expect(counterUpdates(prisma.$executeRaw)).toHaveLength(1);
    const params = boundValues(counterUpdates(prisma.$executeRaw)[0].slice(1));
    for (const need of makeNeeds(total)) {
      expect(params).toContain(need.id);
    }
  });

  it('counts every need by category alone while the dictionary covers none of them', async () => {
    const { processor, prisma, searchTerms } = makeHarness(BUSINESS, makeNeeds(3));

    await run(processor);

    expect(counterUpdates(prisma.$executeRaw)).toHaveLength(1);
    const [sql] = counterUpdates(prisma.$executeRaw)[0];
    expect(sql.join('?')).not.toContain('business_services');
    expect(searchTerms.getActiveTerms).not.toHaveBeenCalled();
    expect(searchTerms.loadActiveTerms).not.toHaveBeenCalled();
  });

  it('counts needs with related terms the way the need-created dispatch matched them', async () => {
    const { processor, prisma } = makeHarness(BUSINESS, makeNeeds(4), {
      relatedTerms: {
        'need-1': ['drywall'],
        'need-3': ['drywall'],
        'need-4': ['tile repair'],
      },
    });

    await run(processor);

    // One statement per distinct term list: need-2 alone, need-1 with need-3, need-4 alone.
    expect(counterUpdates(prisma.$executeRaw)).toHaveLength(3);

    const statements = counterUpdates(prisma.$executeRaw).map((call) => boundValues(call.slice(1)));
    const statementFor = (needId: string) => statements.filter((params) => params.includes(needId));

    expect(statementFor('need-2')).toHaveLength(1);
    expect(statementFor('need-2')[0]).not.toContain('%drywall%');

    expect(statementFor('need-1')).toEqual(statementFor('need-3'));
    expect(statementFor('need-1')[0]).toContain('%drywall%');

    expect(statementFor('need-4')[0]).toEqual(expect.arrayContaining(['%tile%', '%repair%']));
    expect(statementFor('need-4')[0]).not.toContain('%drywall%');
  });

  it('sends no second push for a need the business was already told about', async () => {
    // The unique index rejects the insert; the pair has already been notified by the
    // need-created fan-out, so the backfill must leave it alone.
    const deliveryCreate = jest
      .fn()
      .mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      )
      .mockResolvedValue({});

    const { processor, prisma } = makeHarness(BUSINESS, makeNeeds(3), { deliveryCreate });

    await run(processor);

    expect(deliveryCreate).toHaveBeenCalledTimes(3);
    expect(prisma.notification.create).toHaveBeenCalledTimes(2);
    expect(prisma.notification.create).not.toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ data: { needId: 'need-1' } }) }),
    );
  });
});

describe('NotificationsProcessor — service area backfill, related services', () => {
  it("asks for needs of every category, own categories first, never the owner's own", async () => {
    const { processor, prisma } = makeHarness(BUSINESS, makeNeeds(1));

    await run(processor);

    const [sql, ...args] = prisma.$queryRaw.mock.calls[0] as [string[], ...unknown[]];
    const text = sql
      .reduce((acc, part, i) => acc + sqlText(args[i - 1]) + part)
      .replace(/\s+/g, ' ');

    expect(text).not.toMatch(/WHERE n\."categoryId" =/);
    // Every category the business sits in, and the sections above them -- not the primary alone.
    expect(text).toMatch(
      /ORDER BY EXISTS \( SELECT 1 FROM business_categories bc .+ \) DESC, n\."createdAt" DESC/,
    );
    expect(text).toContain('n."userId" <>');
    expect(boundValues(args)).toEqual(expect.arrayContaining([BUSINESS.ownerUserId]));
  });

  it('pushes and records a need from another category the business offers a related service for', async () => {
    const related = otherCategoryNeed('need-related');
    const { processor, prisma } = makeHarness(BUSINESS, [related], {
      relatedTerms: { 'need-related': ['drywall'] },
      offered: [true],
    });

    await run(processor);

    const offeredCall = (prisma.$queryRaw.mock.calls as [string[], ...unknown[]][]).find(
      ([strings]) => isOfferedQuery(strings),
    )!;
    expect(boundValues(offeredCall.slice(1))).toEqual(
      expect.arrayContaining(['%drywall%', BUSINESS.id]),
    );

    expect(prisma.needBusinessMatch.createMany).toHaveBeenCalledWith({
      data: [{ needId: 'need-related', businessId: BUSINESS.id }],
      skipDuplicates: true,
    });
    const [insert] = exposureInserts(prisma.$executeRaw);
    expect(boundValues(insert.slice(1))).toEqual(['need-related', BUSINESS.id]);
    expect(prisma.notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ data: { needId: 'need-related' } }),
      }),
    );
  });

  it('reaches a need on the parent section and one on an additional subcategory, by category alone', async () => {
    const section = { ...otherCategoryNeed('need-section'), categoryId: 'category-parent' };
    const extra = { ...otherCategoryNeed('need-extra', 1), categoryId: 'category-extra' };
    const { processor, prisma } = makeHarness(BUSINESS, [section, extra], {
      businessCategories: [
        { categoryId: BUSINESS.categoryId, parentId: 'category-parent' },
        { categoryId: 'category-extra', parentId: 'category-parent' },
      ],
    });

    await run(processor);

    // No related terms at all: both come in through the category half of matching.
    expect(prisma.$queryRaw.mock.calls.some(([strings]) => isOfferedQuery(strings))).toBe(false);
    expect(prisma.needBusinessMatch.createMany).toHaveBeenCalledWith({
      data: [
        { needId: 'need-section', businessId: BUSINESS.id },
        { needId: 'need-extra', businessId: BUSINESS.id },
      ],
      skipDuplicates: true,
    });
  });

  it('leaves out a need from another category the business does not offer', async () => {
    const { processor, prisma } = makeHarness(
      BUSINESS,
      [otherCategoryNeed('need-related'), otherCategoryNeed('need-uncovered')],
      { relatedTerms: { 'need-related': ['drywall'] }, offered: [false] },
    );

    await run(processor);

    // Only the covered need was worth asking about; the uncovered one matches nothing.
    expect(
      (prisma.$queryRaw.mock.calls as [string[]][]).filter(([strings]) => isOfferedQuery(strings)),
    ).toHaveLength(1);
    expect(prisma.needBusinessMatch.createMany).not.toHaveBeenCalled();
    expect(prisma.notification.create).not.toHaveBeenCalled();
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });

  it('spends the push cap on the newest matched needs, whatever their category', async () => {
    const own = makeNeeds(SERVICE_AREA_PUSH_CAP); // need-1 newest ... need-10 oldest
    const newestRelated = otherCategoryNeed('need-related', -5); // newer than all of them
    const { processor, prisma } = makeHarness(BUSINESS, [...own, newestRelated], {
      relatedTerms: { 'need-related': ['drywall'] },
      offered: [true],
    });

    await run(processor);

    const pushed = (
      prisma.notification.create.mock.calls as [{ data: { data: { needId: string } } }][]
    ).map(([call]) => call.data.data.needId);

    expect(pushed).toHaveLength(SERVICE_AREA_PUSH_CAP);
    expect(pushed[0]).toBe('need-related');
    expect(pushed).not.toContain(`need-${SERVICE_AREA_PUSH_CAP}`);
  });

  it('records a match for every reachable need, including the ones past the push cap', async () => {
    const total = SERVICE_AREA_PUSH_CAP + 3;
    const { processor, prisma } = makeHarness(BUSINESS, makeNeeds(total));

    await run(processor);

    const [{ data }] = prisma.needBusinessMatch.createMany.mock.calls[0] as [
      { data: { needId: string }[] },
    ];
    expect(data.map((pair) => pair.needId)).toEqual(makeNeeds(total).map((need) => need.id));
  });

  it('fails before writing anything when the dictionary cannot be read', async () => {
    const { processor, prisma, serviceRelations } = makeHarness(BUSINESS, makeNeeds(2));
    serviceRelations.loadRelatedTermsResolver.mockRejectedValue(new Error('db down'));

    await expect(run(processor)).rejects.toThrow('db down');

    expect(prisma.needBusinessMatch.createMany).not.toHaveBeenCalled();
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
    expect(prisma.notification.create).not.toHaveBeenCalled();
  });
});

describe('NotificationsProcessor — business rematch', () => {
  const makeRematchHarness = (result: unknown) => {
    const { prisma } = makeHarness(BUSINESS, []);
    const needMatching = { rematchBusiness: jest.fn().mockResolvedValue(result) };

    const processor = new NotificationsProcessor(
      prisma as unknown as PrismaService,
      {} as FirebaseService,
      { isConfigured: () => false } as unknown as ApnsService,
      {} as MailService,
      { emitCreated: jest.fn() } as unknown as NotificationsService,
      needMatching as unknown as NeedMatchingService,
      { add: jest.fn() } as never,
    );

    const run = (data: NeedRematchBusinessJobPayload) =>
      processor.process({
        name: NEED_REMATCH_BUSINESS_JOB,
        data,
      } as Job<NeedRematchBusinessJobPayload>);

    return { prisma, needMatching, run };
  };

  it('pushes about exactly the needs the rematch reserved, in its order', async () => {
    const { prisma, needMatching, run } = makeRematchHarness({
      businessId: 'business-1',
      ownerUserId: 'owner-1',
      needIdsToNotify: ['need-new', 'need-older'],
    });

    await run({ businessId: 'business-1', notifyNewMatches: true });

    expect(needMatching.rematchBusiness).toHaveBeenCalledWith('business-1', {
      notifyNewMatches: true,
      notifyCategoryMatches: false,
    });
    const pushed = (
      prisma.notification.create.mock.calls as [
        { data: { userId: string; type: NotificationType; data: { needId: string } } },
      ][]
    ).map(([call]) => call.data);
    expect(pushed.map((row) => row.data.needId)).toEqual(['need-new', 'need-older']);
    expect(pushed.every((row) => row.userId === 'owner-1')).toBe(true);
    expect(pushed.every((row) => row.type === NotificationType.NEED_CREATED_NEARBY)).toBe(true);
  });

  it('reads a job queued before the flags existed as "no pushes"', async () => {
    const { needMatching, run } = makeRematchHarness(null);

    await run({ businessId: 'business-1' });

    expect(needMatching.rematchBusiness).toHaveBeenCalledWith('business-1', {
      notifyNewMatches: false,
      notifyCategoryMatches: false,
    });
  });

  it('carries the category-change flag from the job to the rematch', async () => {
    const { needMatching, run } = makeRematchHarness(null);

    await run({ businessId: 'business-1', notifyNewMatches: true, notifyCategoryMatches: true });

    expect(needMatching.rematchBusiness).toHaveBeenCalledWith('business-1', {
      notifyNewMatches: true,
      notifyCategoryMatches: true,
    });
  });

  it('sends nothing when the rematch reserved nothing or the business cannot match', async () => {
    for (const result of [
      null,
      { businessId: 'business-1', ownerUserId: 'owner-1', needIdsToNotify: [] },
    ]) {
      const { prisma, run } = makeRematchHarness(result);

      await run({ businessId: 'business-1', notifyNewMatches: true });

      expect(prisma.notification.create).not.toHaveBeenCalled();
    }
  });
});

describe('NotificationsProcessor — need-created batch', () => {
  it('sends each matched business exactly one notification for the need', async () => {
    const { processor, prisma } = makeHarness(BUSINESS, []);

    await processor.process({
      name: 'need-created-batch',
      data: {
        needId: 'need-1',
        recipients: [
          { ownerUserId: 'owner-1', businessId: 'business-1' },
          { ownerUserId: 'owner-2', businessId: 'business-2' },
        ],
      },
    } as Job<NeedCreatedBatchJobPayload>);

    // One per business, and all of them about this need alone: a business must never be handed
    // the backlog of every need it happens to match just because a new one was posted.
    expect(prisma.notification.create).toHaveBeenCalledTimes(2);
    for (const call of prisma.notification.create.mock.calls as [
      { data: { userId: string; data: unknown } },
    ][]) {
      expect(call[0].data.data).toEqual({ needId: 'need-1' });
    }
    expect(
      (prisma.notification.create.mock.calls as [{ data: { userId: string } }][]).map(
        ([call]) => call.data.userId,
      ),
    ).toEqual(['owner-1', 'owner-2']);
  });
});

describe('NotificationsProcessor — request-time rematch follow-ups', () => {
  const makeFollowUpHarness = () => {
    const { prisma } = makeHarness(BUSINESS, []);
    const needMatching = {
      rematchBusiness: jest.fn(),
      refreshMatchCounters: jest.fn().mockResolvedValue(true),
    };

    const processor = new NotificationsProcessor(
      prisma as unknown as PrismaService,
      {} as FirebaseService,
      { isConfigured: () => false } as unknown as ApnsService,
      {} as MailService,
      { emitCreated: jest.fn() } as unknown as NotificationsService,
      needMatching as unknown as NeedMatchingService,
      { add: jest.fn() } as never,
    );

    return { prisma, needMatching, processor };
  };

  it('pushes about the reserved needs, in order, without rematching', async () => {
    const { prisma, needMatching, processor } = makeFollowUpHarness();

    await processor.process({
      name: NEED_SERVICE_MATCH_PUSH_JOB,
      data: {
        businessId: 'business-1',
        ownerUserId: 'owner-1',
        needIds: ['need-new', 'need-older'],
      },
    } as Job<NeedServiceMatchPushJobPayload>);

    expect(needMatching.rematchBusiness).not.toHaveBeenCalled();
    const pushed = (
      prisma.notification.create.mock.calls as [
        { data: { userId: string; data: { needId: string } } },
      ][]
    ).map(([call]) => call.data);
    expect(pushed.map((row) => row.data.needId)).toEqual(['need-new', 'need-older']);
    expect(pushed.every((row) => row.userId === 'owner-1')).toBe(true);
  });

  it('refreshes the counters of the given needs', async () => {
    const { needMatching, processor } = makeFollowUpHarness();

    await processor.process({
      name: NEED_REFRESH_MATCH_COUNTERS_JOB,
      data: { needIds: ['need-1', 'need-2'] },
    } as Job<NeedRefreshMatchCountersJobPayload>);

    expect(needMatching.refreshMatchCounters).toHaveBeenCalledWith(['need-1', 'need-2'], {
      strict: true,
    });
  });

  it('throws when the refresh fails again, so the job is retried', async () => {
    const { needMatching, processor } = makeFollowUpHarness();
    needMatching.refreshMatchCounters.mockResolvedValue(false);

    await expect(
      processor.process({
        name: NEED_REFRESH_MATCH_COUNTERS_JOB,
        data: { needIds: ['need-1'] },
      } as Job<NeedRefreshMatchCountersJobPayload>),
    ).rejects.toThrow();
  });
});
