import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import {
  MAX_ADDITIONAL_CATEGORIES,
  resolveBusinessCategorySelection,
} from '../../src/modules/categories/business-category-selection';

const HOME = 'home';
const PLUMBING = 'plumbing';
const ROOFING = 'roofing';
const RETIRED = 'retired-home-leaf';
const REAL_ESTATE = 'real-estate';
const REALTOR = 'realtor';
const COMMUNITY = 'community';
const OTHER = 'other';

interface Row {
  id: string;
  parentId: string | null;
  isSelectable?: boolean;
}

// Enough home siblings to fill the additional-category limit exactly.
const HOME_EXTRAS = Array.from({ length: MAX_ADDITIONAL_CATEGORIES }, (_, i) => `home-extra-${i}`);

const ROWS: Row[] = [
  { id: HOME, parentId: null },
  { id: PLUMBING, parentId: HOME },
  { id: ROOFING, parentId: HOME },
  ...HOME_EXTRAS.map((id) => ({ id, parentId: HOME })),
  { id: RETIRED, parentId: HOME, isSelectable: false },
  { id: REAL_ESTATE, parentId: null },
  { id: REALTOR, parentId: REAL_ESTATE },
  { id: COMMUNITY, parentId: null },
  { id: OTHER, parentId: null },
];

const toCategory = (row: Row) => ({
  id: row.id,
  slug: row.id,
  parentId: row.parentId,
  isSelectable: row.isSelectable ?? true,
  requiresVerification: false,
  gracePeriodHours: null,
  _count: { children: ROWS.filter((r) => r.parentId === row.id).length },
});

const makeDb = () => {
  const findUnique = jest.fn(({ where }: { where: { id: string } }) => {
    const row = ROWS.find((r) => r.id === where.id);
    return Promise.resolve(row ? toCategory(row) : null);
  });
  const findMany = jest.fn(({ where }: { where: { id: { in: string[] } } }) =>
    Promise.resolve(ROWS.filter((r) => where.id.in.includes(r.id)).map(toCategory)),
  );

  return { category: { findUnique, findMany } };
};

const resolve = (primary: string, additional?: string[]) => {
  const db = makeDb();
  const result = resolveBusinessCategorySelection(
    db as unknown as Prisma.TransactionClient,
    primary,
    additional,
  );
  return { db, result };
};

const expectRejection = async (primary: string, additional: string[] | undefined, msg: string) => {
  const error = await resolve(primary, additional).result.catch((e: unknown) => e);

  expect(error).toBeInstanceOf(BadRequestException);
  expect((error as Error).message).toBe(msg);
};

describe('resolveBusinessCategorySelection', () => {
  describe('main category', () => {
    it('accepts a subcategory', async () => {
      const { result } = resolve(PLUMBING);
      const selection = await result;

      expect(selection.primary.id).toBe(PLUMBING);
      expect(selection.categoryIds).toEqual([PLUMBING]);
    });

    it('accepts a top-level category without children', async () => {
      const { db, result } = resolve(COMMUNITY, []);

      expect((await result).categoryIds).toEqual([COMMUNITY]);
      expect(db.category.findMany).not.toHaveBeenCalled();
    });

    it('rejects a category that has children', async () => {
      await expectRejection(HOME, undefined, 'Select a subcategory');
    });

    it('rejects a category that is not selectable', async () => {
      await expectRejection(RETIRED, undefined, 'Category is not available for selection');
    });

    it('rejects an unknown category', async () => {
      await expectRejection('missing', undefined, 'Category does not exist');
    });
  });

  describe('additional categories', () => {
    it('keeps the main category first and appends siblings', async () => {
      const { result } = resolve(PLUMBING, [ROOFING]);

      expect((await result).categoryIds).toEqual([PLUMBING, ROOFING]);
    });

    it('folds duplicates and the main category away instead of rejecting', async () => {
      const { db, result } = resolve(PLUMBING, [ROOFING, PLUMBING, ROOFING]);

      expect((await result).categoryIds).toEqual([PLUMBING, ROOFING]);
      expect(db.category.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: { in: [ROOFING] } } }),
      );
    });

    it('skips the lookup when only the main category is repeated', async () => {
      const { db, result } = resolve(PLUMBING, [PLUMBING]);

      expect((await result).categoryIds).toEqual([PLUMBING]);
      expect(db.category.findMany).not.toHaveBeenCalled();
    });

    it('accepts exactly the maximum number of additional categories', async () => {
      const { result } = resolve(PLUMBING, HOME_EXTRAS);

      expect((await result).categoryIds).toEqual([PLUMBING, ...HOME_EXTRAS]);
    });

    it('does not count duplicates and the main category towards the limit', async () => {
      const { result } = resolve(PLUMBING, [PLUMBING, ...HOME_EXTRAS, HOME_EXTRAS[0]]);

      expect((await result).categoryIds).toEqual([PLUMBING, ...HOME_EXTRAS]);
    });

    it('rejects more than the maximum number of additional categories', async () => {
      const { db, result } = resolve(PLUMBING, [...HOME_EXTRAS, ROOFING]);
      const error = await result.catch((e: unknown) => e);

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as Error).message).toBe(
        `At most ${MAX_ADDITIONAL_CATEGORIES} additional categories are allowed`,
      );
      expect(db.category.findMany).not.toHaveBeenCalled();
    });

    it('rejects a subcategory from another section', async () => {
      await expectRejection(
        PLUMBING,
        [REALTOR],
        'Additional categories must belong to the same category as the main one',
      );
    });

    it('rejects a parent category as an additional one', async () => {
      await expectRejection(
        PLUMBING,
        [HOME],
        'Some additional categories are not available for selection',
      );
    });

    it('rejects a non-selectable sibling', async () => {
      await expectRejection(
        PLUMBING,
        [RETIRED],
        'Some additional categories are not available for selection',
      );
    });

    it('rejects an unknown additional category', async () => {
      await expectRejection(
        PLUMBING,
        [ROOFING, 'missing'],
        'Some additional categories do not exist',
      );
    });

    it('rejects additional categories for a top-level main category', async () => {
      // Community and Other are both childless and top-level: sharing a null parent is not
      // sharing a section.
      await expectRejection(
        COMMUNITY,
        [OTHER],
        'Additional categories are only allowed for a subcategory as the main category',
      );
    });
  });
});
