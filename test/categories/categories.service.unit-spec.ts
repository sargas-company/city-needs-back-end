import { BusinessStatus } from '@prisma/client';

import { normalizeBusinessesQuery } from '../../src/modules/business/public/query/normalize-businesses-query';
import { buildBaseBusinessFiltersSql } from '../../src/modules/business/public/sql/fragments/base-business-filters.sql';
import {
  CATEGORY_TREE_CACHE_TTL_MS,
  CategoriesService,
} from '../../src/modules/categories/categories.service';
import { ReelsPublicService } from '../../src/modules/reels/public/reels-public.service';
import { PrismaService } from '../../src/prisma/prisma.service';

const HOME = '11111111-1111-4111-8111-111111111111';
const PLUMBING = '22222222-2222-4222-8222-222222222222';
const ROOFING = '33333333-3333-4333-8333-333333333333';
const COMMUNITY = '44444444-4444-4444-8444-444444444444';

const makePrisma = (
  subcategories = [
    { id: PLUMBING, parentId: HOME },
    { id: ROOFING, parentId: HOME },
  ],
) => {
  const findMany = jest.fn().mockImplementation(({ where }: { where: Record<string, unknown> }) =>
    // The tree read asks for subcategories only; every other call is getCategories.
    Promise.resolve('parentId' in where && where.parentId !== null ? subcategories : []),
  );

  return { category: { findMany } };
};

const makeService = (prisma: ReturnType<typeof makePrisma>) =>
  new CategoriesService(prisma as unknown as PrismaService);

describe('CategoriesService.getCategories', () => {
  const whereFor = async (query: Parameters<CategoriesService['getCategories']>[0]) => {
    const prisma = makePrisma();
    await makeService(prisma).getCategories(query);
    return (prisma.category.findMany.mock.calls[0][0] as { where: Record<string, unknown> }).where;
  };

  it('filters by parentId, topLevelOnly and selectableOnly', async () => {
    expect(await whereFor({ parentId: HOME })).toEqual({ parentId: HOME });
    expect(await whereFor({ topLevelOnly: true })).toEqual({ parentId: null });
    expect(await whereFor({ selectableOnly: true })).toEqual({ isSelectable: true });
    expect(await whereFor({ parentId: HOME, topLevelOnly: true })).toEqual({ parentId: null });
  });

  it('counts a parent as active through its children, without clobbering search', async () => {
    const where = await whereFor({ hasActiveBusinesses: true, search: 'home' });
    const active = { some: { status: BusinessStatus.ACTIVE } };

    expect(where.OR).toHaveLength(2);
    expect(where.AND).toEqual([
      { OR: [{ businesses: active }, { children: { some: { businesses: active } } }] },
    ]);
  });
});

describe('CategoriesService.getCategoryIdsWithDescendants', () => {
  afterEach(() => jest.useRealTimers());

  it('returns the parent with its children, and a leaf or unknown id alone', async () => {
    const service = makeService(makePrisma());

    expect(await service.getCategoryIdsWithDescendants(HOME)).toEqual([HOME, PLUMBING, ROOFING]);
    expect(await service.getCategoryIdsWithDescendants(PLUMBING)).toEqual([PLUMBING]);
    expect(await service.getCategoryIdsWithDescendants(COMMUNITY)).toEqual([COMMUNITY]);
  });

  it('reads the tree once per TTL and re-reads after invalidation', async () => {
    jest.useFakeTimers();
    const prisma = makePrisma();
    const service = makeService(prisma);

    await Promise.all([
      service.getCategoryIdsWithDescendants(HOME),
      service.getCategoryIdsWithDescendants(HOME),
    ]);
    expect(prisma.category.findMany).toHaveBeenCalledTimes(1);

    service.invalidateCache();
    await service.getCategoryIdsWithDescendants(HOME);
    expect(prisma.category.findMany).toHaveBeenCalledTimes(2);

    jest.advanceTimersByTime(CATEGORY_TREE_CACHE_TTL_MS + 1);
    await service.getCategoryIdsWithDescendants(HOME);
    expect(prisma.category.findMany).toHaveBeenCalledTimes(3);
  });

  it('degrades to the exact category when the read fails, and does not cache the failure', async () => {
    const prisma = makePrisma();
    prisma.category.findMany.mockRejectedValueOnce(new Error('db down'));
    const service = makeService(prisma);

    expect(await service.getCategoryIdsWithDescendants(HOME)).toEqual([HOME]);
    expect(await service.getCategoryIdsWithDescendants(HOME)).toEqual([HOME, PLUMBING, ROOFING]);
  });
});

describe('buildBaseBusinessFiltersSql category filter', () => {
  it('matches any linked category of the business through EXISTS', () => {
    const query = normalizeBusinessesQuery(
      { categoryId: HOME },
      undefined,
      [],
      [HOME, PLUMBING, ROOFING],
    );
    const sql = buildBaseBusinessFiltersSql(query);

    expect(sql.text).toContain('EXISTS');
    expect(sql.text).toContain('business_categories bc');
    expect(sql.text).not.toContain('b."categoryId" =');
    expect(sql.values).toEqual([HOME, PLUMBING, ROOFING]);
  });

  it('falls back to the exact category when no list was resolved', () => {
    const sql = buildBaseBusinessFiltersSql(normalizeBusinessesQuery({ categoryId: COMMUNITY }));

    expect(sql.values).toEqual([COMMUNITY]);
  });

  it('adds nothing without a category', () => {
    const sql = buildBaseBusinessFiltersSql(normalizeBusinessesQuery({}));

    expect(sql.text).not.toContain('business_categories');
  });
});

describe('ReelsPublicService.getReels category filter', () => {
  const build = () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const service = new ReelsPublicService(
      { reel: { findMany } } as unknown as PrismaService,
      makeService(makePrisma()),
    );
    const businessWhere = () =>
      (findMany.mock.calls[0][0] as { where: { business: Record<string, unknown> } }).where
        .business;

    return { service, businessWhere };
  };

  it('matches any linked category of the business, subcategories included', async () => {
    const { service, businessWhere } = build();

    await service.getReels({ categoryId: HOME }, null);

    expect(businessWhere()).toMatchObject({
      businessCategories: { some: { categoryId: { in: [HOME, PLUMBING, ROOFING] } } },
    });
    expect(businessWhere()).not.toHaveProperty('categoryId');
  });

  it('degrades to the exact category for a childless one', async () => {
    const { service, businessWhere } = build();

    await service.getReels({ categoryId: COMMUNITY }, null);

    expect(businessWhere()).toMatchObject({
      businessCategories: { some: { categoryId: { in: [COMMUNITY] } } },
    });
  });

  it('adds nothing without a category', async () => {
    const { service, businessWhere } = build();

    await service.getReels({}, null);

    expect(businessWhere()).not.toHaveProperty('businessCategories');
  });
});
