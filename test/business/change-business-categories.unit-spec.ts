import { BadRequestException } from '@nestjs/common';
import { BusinessVerificationStatus, Prisma } from '@prisma/client';

import {
  changeBusinessCategories,
  verificationGraceDeadlineFor,
} from '../../src/modules/business/change-business-categories';

// Home Services requires verification with a 48 h grace period, Marketing requires none,
// Real Estate requires it with no grace at all.
const HOME = 'home';
const PLUMBING = 'plumbing';
const ROOFING = 'roofing';
const MARKETING = 'marketing';
const PHOTOGRAPHY = 'photography';
const VIDEOGRAPHY = 'videography';
const REAL_ESTATE = 'real-estate';
const REALTOR = 'realtor';
const HIDDEN = 'hidden-marketing-leaf';

interface Row {
  id: string;
  parentId: string | null;
  requiresVerification: boolean;
  gracePeriodHours: number | null;
  isSelectable?: boolean;
}

const ROWS: Row[] = [
  { id: HOME, parentId: null, requiresVerification: true, gracePeriodHours: 48 },
  { id: PLUMBING, parentId: HOME, requiresVerification: true, gracePeriodHours: 48 },
  { id: ROOFING, parentId: HOME, requiresVerification: true, gracePeriodHours: 48 },
  { id: MARKETING, parentId: null, requiresVerification: false, gracePeriodHours: null },
  { id: PHOTOGRAPHY, parentId: MARKETING, requiresVerification: false, gracePeriodHours: null },
  { id: VIDEOGRAPHY, parentId: MARKETING, requiresVerification: false, gracePeriodHours: null },
  {
    id: HIDDEN,
    parentId: MARKETING,
    requiresVerification: false,
    gracePeriodHours: null,
    isSelectable: false,
  },
  { id: REAL_ESTATE, parentId: null, requiresVerification: true, gracePeriodHours: null },
  { id: REALTOR, parentId: REAL_ESTATE, requiresVerification: true, gracePeriodHours: null },
];

const toCategory = (row: Row) => ({
  ...row,
  slug: row.id,
  isSelectable: row.isSelectable ?? true,
  _count: { children: ROWS.filter((r) => r.parentId === row.id).length },
});

const NOW = new Date('2026-09-24T12:00:00Z');
const RUNNING_DEADLINE = new Date('2026-09-25T00:00:00Z');

const makeTx = (currentLinks: string[], approvedVerifications = 0) => {
  const tx = {
    category: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) => {
        const row = ROWS.find((r) => r.id === where.id);
        return Promise.resolve(row ? toCategory(row) : null);
      }),
      findMany: jest.fn(({ where }: { where: { id: { in: string[] } } }) =>
        Promise.resolve(ROWS.filter((r) => where.id.in.includes(r.id)).map(toCategory)),
      ),
    },
    businessCategory: {
      findMany: jest.fn().mockResolvedValue(currentLinks.map((categoryId) => ({ categoryId }))),
      deleteMany: jest.fn().mockResolvedValue({ count: currentLinks.length }),
      createMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    business: { update: jest.fn().mockResolvedValue({}) },
    businessVerification: { count: jest.fn().mockResolvedValue(approvedVerifications) },
  };
  return tx;
};

const business = (categoryId: string, verificationGraceDeadlineAt: Date | null = null) => ({
  id: 'business-1',
  categoryId,
  verificationGraceDeadlineAt,
});

const change = (
  tx: ReturnType<typeof makeTx>,
  current: ReturnType<typeof business>,
  primary: string,
  additional?: string[],
) =>
  changeBusinessCategories(tx as unknown as Prisma.TransactionClient, current, primary, additional);

const writtenDeadline = (tx: ReturnType<typeof makeTx>) =>
  (tx.business.update.mock.calls[0][0] as { data: { verificationGraceDeadlineAt: Date | null } })
    .data.verificationGraceDeadlineAt;

describe('changeBusinessCategories', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('business_categories', () => {
    it('rewrites the links whole when moving to another section', async () => {
      const tx = makeTx([PHOTOGRAPHY, VIDEOGRAPHY]);

      const result = await change(tx, business(PHOTOGRAPHY), PLUMBING, [ROOFING]);

      expect(result).toMatchObject({ changed: true, categoryIds: [PLUMBING, ROOFING] });
      expect(tx.businessCategory.deleteMany).toHaveBeenCalledWith({
        where: { businessId: 'business-1' },
      });
      expect(tx.businessCategory.createMany).toHaveBeenCalledWith({
        data: [
          { businessId: 'business-1', categoryId: PLUMBING },
          { businessId: 'business-1', categoryId: ROOFING },
        ],
      });
      expect(tx.business.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ categoryId: PLUMBING }) }),
      );
    });

    it('drops additional categories when the list is left out', async () => {
      const tx = makeTx([PLUMBING, ROOFING]);

      const result = await change(tx, business(PLUMBING), PLUMBING);

      expect(result).toMatchObject({ changed: true, categoryIds: [PLUMBING] });
      expect(tx.businessCategory.createMany).toHaveBeenCalledWith({
        data: [{ businessId: 'business-1', categoryId: PLUMBING }],
      });
      // Same primary: only the change is stamped, the category and the deadline stay.
      expect(tx.business.update).toHaveBeenCalledWith({
        where: { id: 'business-1' },
        data: { categoriesChangedAt: NOW },
      });
    });

    it('stamps the change, so needs lost with it read as CATEGORY_MISMATCH', async () => {
      const tx = makeTx([PHOTOGRAPHY]);

      await change(tx, business(PHOTOGRAPHY), PLUMBING);

      expect(tx.business.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ categoriesChangedAt: NOW, categoryId: PLUMBING }),
        }),
      );
    });

    it('writes nothing when the selection repeats the current one', async () => {
      const tx = makeTx([PLUMBING, ROOFING]);

      const result = await change(tx, business(PLUMBING), PLUMBING, [ROOFING, PLUMBING]);

      expect(result.changed).toBe(false);
      expect(tx.businessCategory.deleteMany).not.toHaveBeenCalled();
      expect(tx.businessCategory.createMany).not.toHaveBeenCalled();
      expect(tx.business.update).not.toHaveBeenCalled();
    });

    it('treats swapping the primary with an additional one as a change', async () => {
      const tx = makeTx([PLUMBING, ROOFING]);

      const result = await change(tx, business(PLUMBING), ROOFING, [PLUMBING]);

      expect(result).toMatchObject({ changed: true, categoryIds: [ROOFING, PLUMBING] });
      expect(tx.business.update).toHaveBeenCalled();
    });
  });

  describe('validation', () => {
    it.each([
      ['a category with children', HOME, [], 'Select a subcategory'],
      ['a hidden category', HIDDEN, [], 'Category is not available for selection'],
      [
        'an additional category from another section',
        PLUMBING,
        [PHOTOGRAPHY],
        'Additional categories must belong to the same category as the main one',
      ],
    ])('rejects %s and writes nothing', async (_label, primary, additional, message) => {
      const tx = makeTx([PHOTOGRAPHY]);

      const error = await change(tx, business(PHOTOGRAPHY), primary, additional).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as Error).message).toBe(message);
      expect(tx.business.update).not.toHaveBeenCalled();
      expect(tx.businessCategory.deleteMany).not.toHaveBeenCalled();
    });
  });

  describe('verification grace deadline', () => {
    it('starts the new grace period when entering verification without an approved one', async () => {
      const tx = makeTx([PHOTOGRAPHY], 0);

      await change(tx, business(PHOTOGRAPHY), PLUMBING);

      expect(writtenDeadline(tx)).toEqual(new Date(NOW.getTime() + 48 * 60 * 60 * 1000));
    });

    it('gives no grace when the new category has no grace period', async () => {
      const tx = makeTx([PHOTOGRAPHY], 0);

      await change(tx, business(PHOTOGRAPHY), REALTOR);

      expect(writtenDeadline(tx)).toEqual(NOW);
    });

    it('sets no deadline when entering verification with an approved one', async () => {
      const tx = makeTx([PHOTOGRAPHY], 1);

      await change(tx, business(PHOTOGRAPHY), PLUMBING);

      expect(tx.businessVerification.count).toHaveBeenCalledWith({
        where: { businessId: 'business-1', status: BusinessVerificationStatus.APPROVED },
      });
      expect(writtenDeadline(tx)).toBeNull();
    });

    it('clears the deadline when leaving verification', async () => {
      const tx = makeTx([PLUMBING]);

      await change(tx, business(PLUMBING, RUNNING_DEADLINE), PHOTOGRAPHY);

      expect(writtenDeadline(tx)).toBeNull();
      expect(tx.businessVerification.count).not.toHaveBeenCalled();
    });

    it('keeps the running deadline between two categories that both require verification', async () => {
      const tx = makeTx([PLUMBING]);

      await change(tx, business(PLUMBING, RUNNING_DEADLINE), REALTOR);

      expect(writtenDeadline(tx)).toBe(RUNNING_DEADLINE);
      expect(tx.businessVerification.count).not.toHaveBeenCalled();
    });

    it('never touches the verification rows themselves', async () => {
      const tx = makeTx([PHOTOGRAPHY], 1);

      await change(tx, business(PHOTOGRAPHY), PLUMBING);

      expect(Object.keys(tx.businessVerification)).toEqual(['count']);
    });
  });
});

describe('verificationGraceDeadlineFor', () => {
  it('is null for a category without verification', () => {
    expect(
      verificationGraceDeadlineFor({ requiresVerification: false, gracePeriodHours: 48 }, NOW),
    ).toBeNull();
  });

  it('is now for a category without a grace period', () => {
    expect(
      verificationGraceDeadlineFor({ requiresVerification: true, gracePeriodHours: null }, NOW),
    ).toEqual(NOW);
  });

  it('adds the grace period in hours', () => {
    expect(
      verificationGraceDeadlineFor({ requiresVerification: true, gracePeriodHours: 2 }, NOW),
    ).toEqual(new Date('2026-09-24T14:00:00Z'));
  });
});
