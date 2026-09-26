import { BusinessStatus, NeedNotificationSource, ServiceAreaType } from '@prisma/client';

import {
  NeedMatchingService,
  REMATCH_NEEDS_CHUNK_SIZE,
  SERVICE_MATCH_PUSH_CAP,
  SERVICE_MATCH_PUSH_WINDOW_MS,
} from '../../src/modules/notifications/need-matching.service';
import { SearchTermsService } from '../../src/modules/search-terms/search-terms.service';
import { ServiceRelationsService } from '../../src/modules/service-relations/service-relations.service';
import { PrismaService } from '../../src/prisma/prisma.service';

const BUSINESS = {
  id: 'biz-1',
  ownerUserId: 'owner-1',
  categoryId: 'cat-own',
  status: BusinessStatus.ACTIVE,
  serviceAreaType: ServiceAreaType.RADIUS,
  serviceRadiusKm: 25,
  location: { lat: 52.13, lng: -106.67 },
};

type RawCall = [readonly string[], ...unknown[]];

const flatValues = (args: unknown[]): unknown[] =>
  args.flatMap((arg) =>
    typeof arg === 'object' && arg !== null && 'values' in arg && 'strings' in arg
      ? flatValues((arg as { values: unknown[] }).values)
      : [arg],
  );

/** Flattens nested `Prisma.Sql` fragments so assertions can read the whole statement. */
const textOf = ([strings, ...values]: RawCall): string =>
  strings.reduce((acc, part, i) => {
    if (i === 0) return part;
    const value = values[i - 1];
    const nested =
      typeof value === 'object' && value !== null && 'strings' in value && 'values' in value
        ? textOf([
            (value as { strings: string[] }).strings,
            ...(value as { values: unknown[] }).values,
          ])
        : '?';
    return acc + nested + part;
  }, '');

interface Harness {
  service: NeedMatchingService;
  prisma: {
    $transaction: jest.Mock;
    $queryRaw: jest.Mock;
    $executeRaw: jest.Mock;
    business: { findUnique: jest.Mock };
    businessCategory: { findMany: jest.Mock };
    need: { findMany: jest.Mock };
    needBusinessMatch: { createMany: jest.Mock; findMany: jest.Mock };
    needNotificationDelivery: {
      findMany: jest.Mock;
      count: jest.Mock;
      createManyAndReturn: jest.Mock;
    };
  };
  serviceRelations: { getRelatedTerms: jest.Mock; loadRelatedTermsResolver: jest.Mock };
  searchTerms: { getActiveTerms: jest.Mock; loadActiveTerms: jest.Mock };
  calls: (fragment: string) => RawCall[];
}

const makeHarness = (
  options: {
    business?: typeof BUSINESS | null;
    candidates?: {
      id: string;
      categoryId: string;
      description: string;
      withinServiceArea: boolean;
      hasMatch: boolean;
    }[];
    /** Description -> related terms. */
    relatedTerms?: Record<string, string[]>;
    /** Answer of the `ARRAY[...]` query, one flag per distinct term list. */
    offered?: boolean[];
    /** Rows the DELETE reports as removed. */
    removed?: { needId: string }[];
    /** Pairs the need-centric match query returns. */
    pairs?: { needId: string; businessId: string }[];
    /** The business's `business_categories` rows. Defaults to `cat-own` alone, top-level. */
    businessCategories?: { categoryId: string; parentId: string | null }[];
  } = {},
): Harness => {
  const resolve = (description: string) => options.relatedTerms?.[description] ?? [];

  const prisma: Harness['prisma'] = {
    $transaction: jest.fn(),
    $queryRaw: jest.fn().mockImplementation((strings: readonly string[]) => {
      const sql = strings.join('?');
      if (sql.includes('pg_advisory_xact_lock')) return Promise.resolve([{ '?column?': 1 }]);
      if (sql.includes('ARRAY[')) return Promise.resolve([{ matches: options.offered ?? [] }]);
      if (sql.includes('DELETE FROM need_business_matches')) {
        return Promise.resolve(options.removed ?? []);
      }
      if (sql.includes('"hasMatch"')) return Promise.resolve(options.candidates ?? []);
      if (sql.includes('AS "needId", b.id AS "businessId"')) {
        return Promise.resolve(options.pairs ?? []);
      }
      return Promise.resolve([]);
    }),
    $executeRaw: jest.fn().mockResolvedValue(0),
    business: {
      findUnique: jest
        .fn()
        .mockResolvedValue(options.business === undefined ? BUSINESS : options.business),
    },
    businessCategory: {
      findMany: jest
        .fn()
        .mockResolvedValue(
          (options.businessCategories ?? [{ categoryId: 'cat-own', parentId: null }]).map(
            ({ categoryId, parentId }) => ({ categoryId, category: { parentId } }),
          ),
        ),
    },
    need: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    needBusinessMatch: {
      createMany: jest.fn().mockResolvedValue({ count: 0 }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    // Defaults: nothing delivered yet, budget untouched, every reservation inserted.
    needNotificationDelivery: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      createManyAndReturn: jest
        .fn()
        .mockImplementation(({ data }: { data: { needId: string }[] }) =>
          Promise.resolve(data.map(({ needId }) => ({ needId }))),
        ),
    },
  };
  prisma.$transaction.mockImplementation((cb: (tx: typeof prisma) => unknown) => cb(prisma));

  const serviceRelations = {
    getRelatedTerms: jest.fn().mockImplementation((d: string) => Promise.resolve(resolve(d))),
    loadRelatedTermsResolver: jest.fn().mockResolvedValue(resolve),
  };
  const searchTerms = {
    getActiveTerms: jest.fn().mockResolvedValue([]),
    loadActiveTerms: jest.fn().mockResolvedValue([]),
  };

  const service = new NeedMatchingService(
    prisma as unknown as PrismaService,
    serviceRelations as unknown as ServiceRelationsService,
    searchTerms as unknown as SearchTermsService,
  );

  const calls = (fragment: string) =>
    (prisma.$queryRaw.mock.calls as RawCall[]).filter(([strings]) =>
      strings.join('?').includes(fragment),
    );

  return { service, prisma, serviceRelations, searchTerms, calls };
};

const candidate = (
  id: string,
  categoryId: string,
  flags: { withinServiceArea: boolean; hasMatch: boolean },
) => ({ id, categoryId, description: id, ...flags });

describe('NeedMatchingService.rematchBusiness', () => {
  it.each([
    ['missing', null],
    ['not ACTIVE', { ...BUSINESS, status: BusinessStatus.SUSPENDED }],
    ['without a location', { ...BUSINESS, location: null }],
  ])('touches nothing for a business that is %s', async (_label, business) => {
    const { service, prisma, calls } = makeHarness({
      business: business as unknown as typeof BUSINESS,
    });

    await service.rematchBusiness('biz-1', { notifyNewMatches: false });

    expect(calls('"hasMatch"')).toHaveLength(0);
    expect(prisma.needBusinessMatch.createMany).not.toHaveBeenCalled();
    expect(calls('DELETE')).toHaveLength(0);
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });

  it('takes the rematch lock before reading anything', async () => {
    const { service, prisma } = makeHarness();

    await service.rematchBusiness('biz-1', { notifyNewMatches: false });

    const [firstRaw] = prisma.$queryRaw.mock.calls[0] as RawCall;
    expect(firstRaw.join('?')).toContain('pg_advisory_xact_lock');
    expect(prisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      prisma.business.findUnique.mock.invocationCallOrder[0],
    );
  });

  it('looks at active needs in its area or already matched to it, never its own needs', async () => {
    const { service, calls } = makeHarness();

    await service.rematchBusiness('biz-1', { notifyNewMatches: false });

    const [query] = calls('"hasMatch"');
    const text = textOf(query).replace(/\s+/g, ' ');
    expect(text).toContain('n."expiresAt" > now()');
    expect(text).toContain('n."userId" <> ?');
    expect(text).toMatch(/AND \(.+ OR EXISTS \( SELECT 1 FROM need_business_matches m/);
    expect(flatValues(query.slice(1))).toEqual(expect.arrayContaining(['owner-1', 'biz-1', 500]));
  });

  it('adds the matches it now has and removes the ones it lost', async () => {
    const { service, prisma, calls } = makeHarness({
      candidates: [
        candidate('own-new', 'cat-own', { withinServiceArea: true, hasMatch: false }),
        candidate('related-new', 'cat-other', { withinServiceArea: true, hasMatch: false }),
        candidate('related-lost', 'cat-third', { withinServiceArea: true, hasMatch: true }),
        candidate('own-out-of-area', 'cat-own', { withinServiceArea: false, hasMatch: true }),
        candidate('own-kept', 'cat-own', { withinServiceArea: true, hasMatch: true }),
        candidate('uncovered', 'cat-other', { withinServiceArea: true, hasMatch: false }),
      ],
      relatedTerms: { 'related-new': ['drywall'], 'related-lost': ['tile repair'] },
      // Term lists in first-seen order: ['drywall'] is offered, ['tile repair'] no longer is.
      offered: [true, false],
      removed: [{ needId: 'related-lost' }],
    });

    await service.rematchBusiness('biz-1', { notifyNewMatches: false });

    expect(prisma.needBusinessMatch.createMany).toHaveBeenCalledWith({
      data: [
        { needId: 'own-new', businessId: 'biz-1' },
        { needId: 'related-new', businessId: 'biz-1' },
      ],
      skipDuplicates: true,
    });

    const [deletion] = calls('DELETE FROM need_business_matches');
    const deleted = flatValues(deletion.slice(1));
    expect(deleted).toEqual(['related-lost', 'biz-1', 'own-out-of-area', 'biz-1']);

    // Counters of the needs whose rows actually changed: both additions, and the one removal
    // the claim rule let through.
    const [refresh] = (prisma.$executeRaw.mock.calls as RawCall[]).filter(([strings]) =>
      strings.join('?').includes('"matchedBusinessCount"'),
    );
    expect([...new Set(flatValues(refresh.slice(1)))]).toEqual([
      'own-new',
      'related-new',
      'related-lost',
    ]);
  });

  it('keeps a lost match only where the business has offered on the need', async () => {
    const { service, calls } = makeHarness({
      candidates: [candidate('lost', 'cat-other', { withinServiceArea: true, hasMatch: true })],
    });

    await service.rematchBusiness('biz-1', { notifyNewMatches: false });

    const text = textOf(calls('DELETE FROM need_business_matches')[0]).replace(/\s+/g, ' ');
    expect(text).toContain('NOT EXISTS ( SELECT 1 FROM offers o');
    // Being pushed about the need or opening it is no reason to keep it in the feed.
    expect(text).not.toContain('need_notification_deliveries');
    expect(text).not.toContain('need_views');
  });

  it('never removes anything from the exposure history', async () => {
    const { service, prisma, calls } = makeHarness({
      candidates: [
        candidate('new', 'cat-own', { withinServiceArea: true, hasMatch: false }),
        candidate('lost', 'cat-other', { withinServiceArea: true, hasMatch: true }),
      ],
      removed: [{ needId: 'lost' }],
    });

    await service.rematchBusiness('biz-1', { notifyNewMatches: false });

    const inserts = (prisma.$executeRaw.mock.calls as RawCall[]).filter(([strings]) =>
      strings.join('?').includes('INSERT INTO need_business_exposures'),
    );
    expect(inserts).toHaveLength(1);
    expect(textOf(inserts[0])).toContain('INSERT INTO need_business_exposures');
    expect(flatValues(inserts[0].slice(1))).toEqual(['new', 'biz-1']);
    // The lost match leaves its history alone: no statement of any kind deletes from it.
    expect(calls('need_business_exposures')).toHaveLength(0);
  });

  it('reads the dictionary fresh and fails before writing when it cannot', async () => {
    const { service, prisma, serviceRelations } = makeHarness({
      candidates: [candidate('n1', 'cat-other', { withinServiceArea: true, hasMatch: true })],
    });
    serviceRelations.loadRelatedTermsResolver.mockRejectedValue(new Error('db down'));

    await expect(service.rematchBusiness('biz-1', { notifyNewMatches: false })).rejects.toThrow(
      'db down',
    );

    expect(serviceRelations.getRelatedTerms).not.toHaveBeenCalled();
    expect(prisma.needBusinessMatch.createMany).not.toHaveBeenCalled();
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });
});

describe('NeedMatchingService.rematchBusiness — subcategories', () => {
  // A plumber that also does roofing: both subcategories of Home Services.
  const plumber = {
    businessCategories: [
      { categoryId: 'plumbing', parentId: 'home' },
      { categoryId: 'roofing', parentId: 'home' },
    ],
  };

  it('keeps the matches of a section-level need and of an additional subcategory', async () => {
    const { service, prisma, calls } = makeHarness({
      ...plumber,
      candidates: [
        candidate('section', 'home', { withinServiceArea: true, hasMatch: true }),
        candidate('extra', 'roofing', { withinServiceArea: true, hasMatch: true }),
        candidate('sibling', 'electrical', { withinServiceArea: true, hasMatch: true }),
      ],
      removed: [{ needId: 'sibling' }],
    });

    await service.rematchBusiness('biz-1', { notifyNewMatches: true });

    expect(prisma.businessCategory.findMany).toHaveBeenCalledWith({
      where: { businessId: 'biz-1' },
      select: { categoryId: true, category: { select: { parentId: true } } },
    });
    // Only the need of a subcategory the business does not sit in loses its match.
    const [deletion] = calls('DELETE FROM need_business_matches');
    expect(flatValues(deletion.slice(1))).toEqual(['sibling', 'biz-1']);
  });

  it('adds them by category, without a push: they were not brought by a services change', async () => {
    const { service, prisma } = makeHarness({
      ...plumber,
      candidates: [
        candidate('section', 'home', { withinServiceArea: true, hasMatch: false }),
        candidate('extra', 'roofing', { withinServiceArea: true, hasMatch: false }),
      ],
    });

    const result = await service.rematchBusiness('biz-1', { notifyNewMatches: true });

    expect(prisma.needBusinessMatch.createMany).toHaveBeenCalledWith({
      data: [
        { needId: 'section', businessId: 'biz-1' },
        { needId: 'extra', businessId: 'biz-1' },
      ],
      skipDuplicates: true,
    });
    expect(result?.needIdsToNotify).toEqual([]);
  });
});

describe('NeedMatchingService.rematchBusiness — pushes about new matches', () => {
  // Newest first, as the candidate query orders them. `cat-own` is the business's category.
  const newMatches = [
    candidate('related-1', 'cat-other', { withinServiceArea: true, hasMatch: false }),
    candidate('own-1', 'cat-own', { withinServiceArea: true, hasMatch: false }),
    candidate('related-2', 'cat-third', { withinServiceArea: true, hasMatch: false }),
    candidate('related-kept', 'cat-other', { withinServiceArea: true, hasMatch: true }),
  ];
  const offeredAll = {
    relatedTerms: { 'related-1': ['a'], 'related-2': ['b'], 'related-kept': ['c'] },
    offered: [true, true, true],
  };

  it('reserves nothing and returns no pushes without notifyNewMatches', async () => {
    const { service, prisma } = makeHarness({ candidates: newMatches, ...offeredAll });

    const result = await service.rematchBusiness('biz-1', { notifyNewMatches: false });

    expect(result).toEqual({ businessId: 'biz-1', ownerUserId: 'owner-1', needIdsToNotify: [] });
    expect(prisma.needNotificationDelivery.createManyAndReturn).not.toHaveBeenCalled();
    expect(prisma.needNotificationDelivery.count).not.toHaveBeenCalled();
  });

  it('reserves the newly matched needs from other categories, newest first', async () => {
    const { service, prisma } = makeHarness({ candidates: newMatches, ...offeredAll });

    const result = await service.rematchBusiness('biz-1', { notifyNewMatches: true });

    // own-1 matched by category — not brought by the service change; related-kept was matched
    // already.
    expect(result?.needIdsToNotify).toEqual(['related-1', 'related-2']);
    expect(prisma.needNotificationDelivery.createManyAndReturn).toHaveBeenCalledWith({
      data: [
        { needId: 'related-1', businessId: 'biz-1', source: NeedNotificationSource.SERVICE_MATCH },
        { needId: 'related-2', businessId: 'biz-1', source: NeedNotificationSource.SERVICE_MATCH },
      ],
      skipDuplicates: true,
      select: { needId: true },
    });
  });

  it('also reserves needs of its own categories after a category change', async () => {
    const { service, prisma } = makeHarness({ candidates: newMatches, ...offeredAll });

    const result = await service.rematchBusiness('biz-1', {
      notifyNewMatches: true,
      notifyCategoryMatches: true,
    });

    // own-1 is news now: the change of category is what brought it in. related-kept was
    // matched already, so it still is not.
    expect(result?.needIdsToNotify).toEqual(['related-1', 'own-1', 'related-2']);
    expect(prisma.needNotificationDelivery.createManyAndReturn).toHaveBeenCalledWith(
      expect.objectContaining({
        data: ['related-1', 'own-1', 'related-2'].map((needId) => ({
          needId,
          businessId: 'biz-1',
          source: NeedNotificationSource.SERVICE_MATCH,
        })),
      }),
    );
  });

  it('pushes nothing about category needs without notifyNewMatches, whatever the other flag says', async () => {
    const { service, prisma } = makeHarness({ candidates: newMatches, ...offeredAll });

    const result = await service.rematchBusiness('biz-1', {
      notifyNewMatches: false,
      notifyCategoryMatches: true,
    });

    expect(result?.needIdsToNotify).toEqual([]);
    expect(prisma.needNotificationDelivery.createManyAndReturn).not.toHaveBeenCalled();
  });

  it('skips a need the business was already pushed about, whatever pushed it', async () => {
    const { service, prisma } = makeHarness({ candidates: newMatches, ...offeredAll });
    prisma.needNotificationDelivery.findMany.mockResolvedValue([{ needId: 'related-1' }]);

    const result = await service.rematchBusiness('biz-1', { notifyNewMatches: true });

    expect(result?.needIdsToNotify).toEqual(['related-2']);
  });

  it('spends only what is left of the shared budget in the window', async () => {
    const { service, prisma } = makeHarness({ candidates: newMatches, ...offeredAll });
    prisma.needNotificationDelivery.count.mockResolvedValue(SERVICE_MATCH_PUSH_CAP - 1);

    const before = Date.now();
    const result = await service.rematchBusiness('biz-1', { notifyNewMatches: true });

    expect(result?.needIdsToNotify).toEqual(['related-1']);

    const [{ where }] = prisma.needNotificationDelivery.count.mock.calls[0] as [
      { where: { businessId: string; source: string; attemptedAt: { gte: Date } } },
    ];
    expect(where.businessId).toBe('biz-1');
    // Counted from this kind of push only: new-need pushes do not eat the budget.
    expect(where.source).toBe(NeedNotificationSource.SERVICE_MATCH);
    expect(before - where.attemptedAt.gte.getTime()).toBeGreaterThanOrEqual(
      SERVICE_MATCH_PUSH_WINDOW_MS - 1000,
    );
    expect(before - where.attemptedAt.gte.getTime()).toBeLessThanOrEqual(
      SERVICE_MATCH_PUSH_WINDOW_MS + 1000,
    );
  });

  it('reserves nothing once the budget is spent, but still records the matches', async () => {
    const { service, prisma } = makeHarness({ candidates: newMatches, ...offeredAll });
    prisma.needNotificationDelivery.count.mockResolvedValue(SERVICE_MATCH_PUSH_CAP);

    const result = await service.rematchBusiness('biz-1', { notifyNewMatches: true });

    expect(result?.needIdsToNotify).toEqual([]);
    expect(prisma.needNotificationDelivery.createManyAndReturn).not.toHaveBeenCalled();
    expect(prisma.needBusinessMatch.createMany).toHaveBeenCalled();
  });

  it('returns only the rows actually inserted, in newest-first order', async () => {
    const { service, prisma } = makeHarness({ candidates: newMatches, ...offeredAll });
    // A dispatch seeded related-1 in between; the insert skipped it and returned the rest shuffled.
    prisma.needNotificationDelivery.createManyAndReturn.mockResolvedValue([
      { needId: 'related-2' },
    ]);

    const result = await service.rematchBusiness('biz-1', { notifyNewMatches: true });

    expect(result?.needIdsToNotify).toEqual(['related-2']);
  });

  it('reserves inside the locked transaction', async () => {
    const { service, prisma } = makeHarness({ candidates: newMatches, ...offeredAll });
    let inTransaction = false;
    prisma.$transaction.mockImplementation(async (cb: (tx: typeof prisma) => unknown) => {
      inTransaction = true;
      try {
        return await cb(prisma);
      } finally {
        inTransaction = false;
      }
    });
    prisma.needNotificationDelivery.createManyAndReturn.mockImplementation(() => {
      expect(inTransaction).toBe(true);
      return Promise.resolve([{ needId: 'related-1' }, { needId: 'related-2' }]);
    });

    await service.rematchBusiness('biz-1', { notifyNewMatches: true });

    expect(prisma.needNotificationDelivery.createManyAndReturn).toHaveBeenCalled();
  });

  it('returns null for a business that cannot match', async () => {
    const { service } = makeHarness({ business: null });

    await expect(service.rematchBusiness('biz-1', { notifyNewMatches: true })).resolves.toBeNull();
  });
});

describe('NeedMatchingService.matchBusiness', () => {
  const candidates = [
    candidate('related-new', 'cat-other', { withinServiceArea: true, hasMatch: false }),
    candidate('related-kept', 'cat-other', { withinServiceArea: true, hasMatch: true }),
  ];
  const offered = { relatedTerms: { 'related-new': ['a'], 'related-kept': ['b'] } };

  it('commits the matches and hands back the changed needs, leaving the counters to the caller', async () => {
    const { service, prisma } = makeHarness({ candidates, ...offered, offered: [true, true] });

    const result = await service.matchBusiness('biz-1', { notifyNewMatches: true });

    expect(result).toEqual({
      businessId: 'biz-1',
      ownerUserId: 'owner-1',
      needIdsToNotify: ['related-new'],
      changedNeedIds: ['related-new'],
    });
    expect(prisma.needBusinessMatch.createMany).toHaveBeenCalled();
    const counterUpdates = (prisma.$executeRaw.mock.calls as RawCall[]).filter(([strings]) =>
      strings.join('?').includes('"matchedBusinessCount"'),
    );
    expect(counterUpdates).toHaveLength(0);
  });

  it('waits for the lock only as long as the caller allows', async () => {
    const { service, prisma } = makeHarness({ candidates, ...offered, offered: [true, true] });

    await service.matchBusiness('biz-1', { notifyNewMatches: false }, { maxWait: 2_000 });

    expect(prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({ maxWait: 2_000 }),
    );
  });

  it('keeps the default wait when none is given', async () => {
    const { service, prisma } = makeHarness({ candidates, ...offered, offered: [true, true] });

    await service.matchBusiness('biz-1', { notifyNewMatches: false });

    expect(prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({ maxWait: 10_000 }),
    );
  });
});

describe('NeedMatchingService.rematchActiveNeeds', () => {
  const needRow = (i: number) => ({
    id: `need-${i}`,
    createdAt: new Date(Date.UTC(2026, 8, 15, 12, 0, 0) - i * 1000),
    description: `need-${i}`,
  });

  it('walks active needs newest first, a chunk per transaction, until a short chunk', async () => {
    const { service, prisma } = makeHarness();
    const firstChunk = Array.from({ length: REMATCH_NEEDS_CHUNK_SIZE }, (_, i) => needRow(i));
    prisma.need.findMany.mockResolvedValueOnce(firstChunk).mockResolvedValueOnce([needRow(9999)]);

    await service.rematchActiveNeeds();

    expect(prisma.$transaction).toHaveBeenCalledTimes(2);

    const [first, second] = (prisma.need.findMany.mock.calls as [{ where: object }][]).map(
      ([args]) => args,
    );
    expect(first.where).not.toHaveProperty('OR');
    const last = firstChunk[firstChunk.length - 1];
    expect(second.where).toHaveProperty('OR', [
      { createdAt: { lt: last.createdAt } },
      { createdAt: last.createdAt, id: { lt: last.id } },
    ]);
  });

  it('adds missing matches and removes the ones no business qualifies for anymore', async () => {
    const { service, prisma, calls } = makeHarness({
      pairs: [
        { needId: 'need-1', businessId: 'biz-kept' },
        { needId: 'need-1', businessId: 'biz-new' },
      ],
      removed: [{ needId: 'need-1' }],
    });
    prisma.need.findMany.mockResolvedValueOnce([needRow(1)]);
    prisma.needBusinessMatch.findMany.mockResolvedValue([
      { needId: 'need-1', businessId: 'biz-kept' },
      { needId: 'need-1', businessId: 'biz-gone' },
    ]);

    await service.rematchActiveNeeds();

    expect(prisma.needBusinessMatch.createMany).toHaveBeenCalledWith({
      data: [{ needId: 'need-1', businessId: 'biz-new' }],
      skipDuplicates: true,
    });
    expect(flatValues(calls('DELETE FROM need_business_matches')[0].slice(1))).toEqual([
      'need-1',
      'biz-gone',
    ]);
  });

  it('matches each need with the same rules as the dispatch: status, author, area', async () => {
    const { service, prisma, calls } = makeHarness({ relatedTerms: { 'need-1': ['drywall'] } });
    prisma.need.findMany.mockResolvedValueOnce([needRow(1), needRow(2)]);

    await service.rematchActiveNeeds();

    // need-1 has terms, need-2 does not: one statement each.
    const statements = calls('AS "needId", b.id AS "businessId"').map((call) =>
      textOf(call).replace(/\s+/g, ' '),
    );
    expect(statements).toHaveLength(2);
    for (const text of statements) {
      expect(text).toContain("AND b.status = 'ACTIVE'");
      expect(text).toContain('AND b."ownerUserId" <> n."userId"');
      expect(text).toContain('JOIN locations l');
    }
    expect(statements.filter((text) => text.includes('business_services'))).toHaveLength(1);
  });

  it('does nothing when there are no active needs', async () => {
    const { service, prisma, calls } = makeHarness();

    await service.rematchActiveNeeds();

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.needBusinessMatch.createMany).not.toHaveBeenCalled();
    expect(calls('DELETE')).toHaveLength(0);
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });
});

describe('NeedMatchingService.refreshMatchCounters', () => {
  const counterText = (prisma: Harness['prisma']) =>
    textOf(prisma.$executeRaw.mock.calls[0] as RawCall).replace(/\s+/g, ' ');

  it('counts the businesses the need reached, the way needsReceived does', async () => {
    const { service, prisma } = makeHarness();

    await service.refreshMatchCounters(['need-1']);

    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
    const text = counterText(prisma);
    // Histories that outlive a category, service or radius change...
    expect(text).toContain('FROM need_business_exposures e');
    expect(text).toContain('FROM need_notification_deliveries d');
    expect(text).toContain('FROM business_service_area_history h');
    expect(text).toContain('b."primaryCategorySince"');
    // ...not the businesses matching the need right now.
    expect(text).not.toContain('business_services');
  });

  it("counts only ACTIVE businesses, and never the need's author", async () => {
    const { service, prisma } = makeHarness();

    await service.refreshMatchCounters(['need-1']);

    const text = counterText(prisma);
    expect(text).toContain("AND b.status = 'ACTIVE'");
    expect(text).toContain('AND b."ownerUserId" <> n."userId"');
  });

  it('refreshes every need in one statement, without reading their descriptions', async () => {
    const { service, prisma } = makeHarness();

    await service.refreshMatchCounters(['need-1', 'need-2']);

    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
    expect(prisma.need.findMany).not.toHaveBeenCalled();
  });

  it('reports whether the refresh went through, without throwing', async () => {
    const { service, prisma } = makeHarness();

    await expect(service.refreshMatchCounters(['need-1'])).resolves.toBe(true);

    prisma.$executeRaw.mockRejectedValue(new Error('db down'));

    await expect(service.refreshMatchCounters(['need-1'])).resolves.toBe(false);
  });

  it('counts nothing to refresh as done', async () => {
    const { service, prisma } = makeHarness();

    await expect(service.refreshMatchCounters([])).resolves.toBe(true);
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });
});

describe('NeedMatchingService.recordMatches', () => {
  it('stores every match, and only the cross-category ones in the exposure history', async () => {
    const { service, prisma } = makeHarness();
    const pairs = [
      { needId: 'need-1', businessId: 'biz-own-category' },
      { needId: 'need-1', businessId: 'biz-related' },
    ];

    await service.recordMatches(prisma as unknown as PrismaService, pairs);

    expect(prisma.needBusinessMatch.createMany).toHaveBeenCalledWith({
      data: pairs,
      skipDuplicates: true,
    });

    const [insert] = prisma.$executeRaw.mock.calls as RawCall[];
    const text = textOf(insert).replace(/\s+/g, ' ');
    expect(text).toContain('INSERT INTO need_business_exposures ("needId", "businessId")');
    expect(text).toContain('JOIN needs n ON n.id = s."needId"');
    expect(text).toContain('JOIN businesses b ON b.id = s."businessId"');
    expect(text).toContain('WHERE n."categoryId" <> b."categoryId"');
    // First exposure keeps its time: a pair already there is not touched.
    expect(text).toContain('ON CONFLICT DO NOTHING');
    expect(flatValues(insert.slice(1))).toEqual([
      'need-1',
      'biz-own-category',
      'need-1',
      'biz-related',
    ]);
  });

  it('writes nothing for no pairs', async () => {
    const { service, prisma } = makeHarness();

    await service.recordMatches(prisma as unknown as PrismaService, []);

    expect(prisma.needBusinessMatch.createMany).not.toHaveBeenCalled();
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });
});
