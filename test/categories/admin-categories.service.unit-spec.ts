import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Queue } from 'bullmq';

import {
  AdminCategoriesService,
  slugifyCategoryTitle,
} from '../../src/modules/categories/admin-categories.service';
import { CategoriesService } from '../../src/modules/categories/categories.service';
import { PrismaService } from '../../src/prisma/prisma.service';

const HOME = '11111111-1111-4111-8111-111111111111';
const PLUMBING = '22222222-2222-4222-8222-222222222222';
const FOOD = '33333333-3333-4333-8333-333333333333';

const counts = (
  over: Partial<Record<'businessCategories' | 'needs' | 'children', number>> = {},
) => ({
  businessCategories: 0,
  needs: 0,
  children: 0,
  ...over,
});

const row = (over: Record<string, unknown> = {}) => ({
  id: PLUMBING,
  title: 'Plumbing',
  slug: 'plumbing',
  parentId: HOME,
  _count: counts(),
  ...over,
});

const setup = () => {
  const category = {
    findMany: jest.fn(),
    findUnique: jest.fn(),
    create: jest.fn().mockImplementation(({ data }) => Promise.resolve(row(data))),
    update: jest
      .fn()
      .mockImplementation(({ where, data }) => Promise.resolve(row({ id: where.id, ...data }))),
    delete: jest.fn().mockResolvedValue(undefined),
  };
  const business = { count: jest.fn().mockResolvedValue(0) };
  const tx = { category, business };
  const prisma = {
    ...tx,
    $transaction: jest.fn().mockImplementation((fn: (client: typeof tx) => unknown) => fn(tx)),
  };
  const categories = { invalidateCache: jest.fn() };
  const queue = { add: jest.fn().mockResolvedValue(undefined) };

  const service = new AdminCategoriesService(
    prisma as unknown as PrismaService,
    categories as unknown as CategoriesService,
    queue as unknown as Queue,
  );

  return { service, category, business, categories, queue };
};

/** findUnique answers by id; the test lists what each id looks like. */
const withCategories = (
  category: ReturnType<typeof setup>['category'],
  byId: Record<string, Record<string, unknown>>,
) => {
  category.findUnique.mockImplementation(({ where }: { where: { id: string } }) =>
    Promise.resolve(byId[where.id] ?? null),
  );
};

describe('slugifyCategoryTitle', () => {
  it('matches the existing slugs', () => {
    expect(slugifyCategoryTitle('Hotel & Restaurant')).toBe('hotel-restaurant');
    expect(slugifyCategoryTitle('  Beauty & Personal Care ')).toBe('beauty-personal-care');
    expect(slugifyCategoryTitle('Café Supplies')).toBe('cafe-supplies');
    expect(slugifyCategoryTitle('&&')).toBe('');
  });
});

describe('AdminCategoriesService.list', () => {
  it('flattens the counters', async () => {
    const { service, category } = setup();
    category.findMany.mockResolvedValue([
      row({ _count: counts({ businessCategories: 3, needs: 5, children: 0 }) }),
    ]);

    const [item] = await service.list();

    expect(item).toMatchObject({
      id: PLUMBING,
      businessesCount: 3,
      needsCount: 5,
      childrenCount: 0,
    });
    expect(item).not.toHaveProperty('_count');
  });
});

describe('AdminCategoriesService.create', () => {
  it('derives the slug from the title and drops the tree cache', async () => {
    const { service, category, categories } = setup();
    withCategories(category, { [HOME]: { parentId: null, _count: counts() } });

    await service.create({ title: 'Snow Removal', parentId: HOME });

    expect(category.create.mock.calls[0][0].data).toMatchObject({
      title: 'Snow Removal',
      slug: 'snow-removal',
      parentId: HOME,
    });
    expect(categories.invalidateCache).toHaveBeenCalled();
  });

  it('refuses a third level', async () => {
    const { service, category } = setup();
    withCategories(category, { [PLUMBING]: { parentId: HOME, _count: counts() } });

    await expect(service.create({ title: 'Pipes', parentId: PLUMBING })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(category.create).not.toHaveBeenCalled();
  });

  it('refuses a parent that still holds businesses', async () => {
    const { service, category } = setup();
    withCategories(category, {
      [FOOD]: { parentId: null, _count: counts({ businessCategories: 2 }) },
    });

    await expect(service.create({ title: 'Bakery', parentId: FOOD })).rejects.toMatchObject({
      response: { errorCode: 'PARENT_CATEGORY_HAS_BUSINESSES', businessesCount: 2 },
    });
  });

  it('reports a taken title as 409 and keeps the cache', async () => {
    const { service, category, categories } = setup();
    category.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: 'test',
        meta: { target: ['title'] },
      }),
    );

    await expect(service.create({ title: 'Plumbing' })).rejects.toMatchObject({
      response: { errorCode: 'CATEGORY_ALREADY_EXISTS' },
    });
    expect(categories.invalidateCache).not.toHaveBeenCalled();
  });
});

describe('AdminCategoriesService.update', () => {
  it('404s on an unknown id', async () => {
    const { service, category } = setup();
    withCategories(category, {});

    await expect(service.update(PLUMBING, { title: 'X' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('edits in place without re-matching needs when the parent stays', async () => {
    const { service, category, categories, queue, business } = setup();
    withCategories(category, { [PLUMBING]: { id: PLUMBING, parentId: HOME, _count: counts() } });

    await service.update(PLUMBING, { isSelectable: false, parentId: HOME });

    expect(business.count).not.toHaveBeenCalled();
    expect(categories.invalidateCache).toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('refuses to put a category with subcategories under another one', async () => {
    const { service, category } = setup();
    withCategories(category, {
      [FOOD]: { id: FOOD, parentId: null, _count: counts({ children: 4 }) },
    });

    await expect(service.update(FOOD, { parentId: HOME })).rejects.toMatchObject({
      response: { errorCode: 'CATEGORY_TREE_TOO_DEEP' },
    });
  });

  it('refuses a move that would split businesses across sections', async () => {
    const { service, category, business } = setup();
    withCategories(category, {
      [PLUMBING]: { id: PLUMBING, parentId: HOME, _count: counts() },
      [FOOD]: { parentId: null, _count: counts() },
    });
    business.count.mockResolvedValue(3);

    await expect(service.update(PLUMBING, { parentId: FOOD })).rejects.toMatchObject({
      response: { errorCode: 'CATEGORY_HAS_MULTI_CATEGORY_BUSINESSES', businessesCount: 3 },
    });
    expect(category.update).not.toHaveBeenCalled();
  });

  it('moves a category, drops the cache and re-matches active needs', async () => {
    const { service, category, categories, queue } = setup();
    withCategories(category, {
      [PLUMBING]: { id: PLUMBING, parentId: HOME, _count: counts() },
    });

    const updated = await service.update(PLUMBING, { parentId: null });

    expect(updated.parentId).toBeNull();
    expect(categories.invalidateCache).toHaveBeenCalled();
    expect(queue.add).toHaveBeenCalledTimes(1);
  });
});

describe('AdminCategoriesService.remove', () => {
  it('refuses a category in use and names the counts', async () => {
    const { service, category } = setup();
    withCategories(category, {
      [PLUMBING]: row({ _count: counts({ businessCategories: 1, needs: 7 }) }),
    });

    await expect(service.remove(PLUMBING)).rejects.toMatchObject({
      response: { errorCode: 'CATEGORY_IN_USE', businessesCount: 1, needsCount: 7 },
    });
    expect(category.delete).not.toHaveBeenCalled();
  });

  it('refuses a category with subcategories', async () => {
    const { service, category } = setup();
    withCategories(category, { [HOME]: row({ id: HOME, _count: counts({ children: 2 }) }) });

    await expect(service.remove(HOME)).rejects.toBeInstanceOf(ConflictException);
  });

  it('deletes an unused category and drops the cache', async () => {
    const { service, category, categories } = setup();
    withCategories(category, { [PLUMBING]: row() });

    await service.remove(PLUMBING);

    expect(category.delete).toHaveBeenCalledWith({ where: { id: PLUMBING } });
    expect(categories.invalidateCache).toHaveBeenCalled();
  });
});
