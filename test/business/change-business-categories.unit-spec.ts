import { BadRequestException, ConflictException } from '@nestjs/common';
import { BusinessVerificationStatus, Prisma } from '@prisma/client';

import { BusinessVerificationNextAction } from '../../src/modules/auth/dto/auth-me.dto';
import {
  ChangeBusinessCategoriesOptions,
  changeBusinessCategories,
  resolveRequestedCategories,
  verificationGraceDeadlineFor,
} from '../../src/modules/business/change-business-categories';
import { REALTORS_CATEGORY_SLUG } from '../../src/modules/categories/categories.constants';
import { paramsOf, sqlOf } from '../utils/raw-sql';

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
  {
    id: REALTORS_CATEGORY_SLUG,
    parentId: REAL_ESTATE,
    requiresVerification: true,
    gracePeriodHours: null,
  },
];

const toCategory = (row: Row) => ({
  ...row,
  slug: row.id,
  isSelectable: row.isSelectable ?? true,
  _count: { children: ROWS.filter((r) => r.parentId === row.id).length },
});

const NOW = new Date('2026-09-24T12:00:00Z');
const RUNNING_DEADLINE = new Date('2026-09-25T00:00:00Z');

/** `cleared`: 1 when the business holds an approved verification or an admin waiver. */
const makeTx = (
  currentLinks: string[],
  cleared = 0,
  latestVerification: BusinessVerificationStatus | null = null,
) => {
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
    business: {
      update: jest.fn().mockResolvedValue({}),
      count: jest.fn().mockResolvedValue(cleared),
    },
    $executeRaw: jest.fn().mockResolvedValue(0),
    businessVerification: {
      findFirst: jest
        .fn()
        .mockResolvedValue(latestVerification === null ? null : { status: latestVerification }),
    },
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
  options?: ChangeBusinessCategoriesOptions,
) =>
  changeBusinessCategories(
    tx as unknown as Prisma.TransactionClient,
    current,
    primary,
    additional,
    options,
  );

/** The admin path: lets a business into verification without clearance, waiving it. */
const ADMIN = { adminUserId: 'admin-1' };

const writtenData = (tx: ReturnType<typeof makeTx>) =>
  (tx.business.update.mock.calls[0][0] as { data: Record<string, unknown> }).data;

const writtenDeadline = (tx: ReturnType<typeof makeTx>) =>
  writtenData(tx).verificationGraceDeadlineAt;

describe('changeBusinessCategories', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('business_categories', () => {
    it('rewrites the links whole when moving to another section', async () => {
      const tx = makeTx([PHOTOGRAPHY, VIDEOGRAPHY], 1);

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
      const tx = makeTx([PHOTOGRAPHY], 1);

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
      const tx = makeTx([PLUMBING, ROOFING], 1);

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

  describe('entering a category that requires verification', () => {
    it('refuses a business without an approved verification and writes nothing', async () => {
      const tx = makeTx([PHOTOGRAPHY], 0);

      const error = await change(tx, business(PHOTOGRAPHY), PLUMBING).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toEqual({
        errorCode: 'CATEGORY_REQUIRES_VERIFICATION',
        message: 'This category requires an approved business verification',
        nextAction: BusinessVerificationNextAction.GO_TO_VERIFICATION,
        verificationStatus: null,
        categoryId: PLUMBING,
      });
      expect(tx.business.update).not.toHaveBeenCalled();
      expect(tx.businessCategory.deleteMany).not.toHaveBeenCalled();
    });

    it.each([
      [BusinessVerificationStatus.PENDING, BusinessVerificationNextAction.WAIT_REVIEW],
      [BusinessVerificationStatus.REJECTED, BusinessVerificationNextAction.RESUBMIT],
      [BusinessVerificationStatus.RESUBMISSION, BusinessVerificationNextAction.RESUBMIT],
    ])('points a business whose latest request is %s to %s', async (latest, nextAction) => {
      const tx = makeTx([PHOTOGRAPHY], 0, latest);

      const error = (await change(tx, business(PHOTOGRAPHY), PLUMBING).catch(
        (e: unknown) => e,
      )) as ConflictException;

      expect(error.getResponse()).toMatchObject({ nextAction, verificationStatus: latest });
    });

    it('refuses a move between two such categories just the same', async () => {
      const tx = makeTx([PLUMBING], 0);

      await expect(
        change(tx, business(PLUMBING, RUNNING_DEADLINE), REALTOR),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('lets a business with an approved verification in', async () => {
      const tx = makeTx([PHOTOGRAPHY], 1);

      const result = await change(tx, business(PHOTOGRAPHY), PLUMBING);

      expect(result.changed).toBe(true);
      expect(tx.businessVerification.findFirst).not.toHaveBeenCalled();
    });

    it('lets a business in on an earlier admin waiver, asking for either', async () => {
      const tx = makeTx([PHOTOGRAPHY], 1);

      await change(tx, business(PHOTOGRAPHY), PLUMBING);

      expect(tx.business.count).toHaveBeenCalledWith({
        where: {
          id: 'business-1',
          OR: [
            { verificationWaivedAt: { not: null } },
            { verifications: { some: { status: BusinessVerificationStatus.APPROVED } } },
          ],
        },
      });
    });

    it('lets the admin move an unverified business in', async () => {
      const tx = makeTx([PHOTOGRAPHY], 0);

      const result = await change(tx, business(PHOTOGRAPHY), PLUMBING, [], ADMIN);

      expect(result).toMatchObject({ changed: true, verificationWaived: true });
    });

    it('checks nothing when the primary stays and only additional categories change', async () => {
      const tx = makeTx([PLUMBING], 0);

      await change(tx, business(PLUMBING), PLUMBING, [ROOFING]);

      expect(tx.business.count).not.toHaveBeenCalled();
      expect(tx.business.update).toHaveBeenCalled();
    });

    it('checks nothing when leaving verification', async () => {
      const tx = makeTx([PLUMBING], 0);

      await change(tx, business(PLUMBING), PHOTOGRAPHY);

      expect(tx.business.count).not.toHaveBeenCalled();
    });
  });

  describe('admin waiver', () => {
    it('counts the admin move as verification: waiver stamped, no grace deadline', async () => {
      const tx = makeTx([PHOTOGRAPHY], 0);

      await change(tx, business(PHOTOGRAPHY), PLUMBING, [], ADMIN);

      expect(writtenData(tx)).toMatchObject({
        verificationWaivedAt: NOW,
        verificationWaivedByAdminId: 'admin-1',
        verificationGraceDeadlineAt: null,
      });
    });

    it('drops a running grace deadline when waiving between two such categories', async () => {
      const tx = makeTx([PLUMBING], 0);

      await change(tx, business(PLUMBING, RUNNING_DEADLINE), REALTOR, [], ADMIN);

      expect(writtenData(tx)).toMatchObject({
        verificationWaivedAt: NOW,
        verificationGraceDeadlineAt: null,
      });
    });

    it('waives nothing for a business that already has clearance', async () => {
      const tx = makeTx([PHOTOGRAPHY], 1);

      const result = await change(tx, business(PHOTOGRAPHY), PLUMBING, [], ADMIN);

      expect(result.verificationWaived).toBe(false);
      expect(writtenData(tx)).not.toHaveProperty('verificationWaivedAt');
    });

    it('waives nothing when the new category does not require verification', async () => {
      const tx = makeTx([PLUMBING], 0);

      const result = await change(tx, business(PLUMBING), PHOTOGRAPHY, [], ADMIN);

      expect(result.verificationWaived).toBe(false);
      expect(writtenData(tx)).not.toHaveProperty('verificationWaivedAt');
    });

    it('waives nothing when only additional categories change', async () => {
      const tx = makeTx([PLUMBING], 0);

      const result = await change(tx, business(PLUMBING), PLUMBING, [ROOFING], ADMIN);

      expect(result.verificationWaived).toBe(false);
      expect(tx.business.count).not.toHaveBeenCalled();
    });
  });

  describe('verification grace deadline', () => {
    it('leaves the deadline alone when entering verification with clearance', async () => {
      const tx = makeTx([PHOTOGRAPHY], 1);

      await change(tx, business(PHOTOGRAPHY), PLUMBING);

      expect(writtenData(tx)).not.toHaveProperty('verificationGraceDeadlineAt');
    });

    it('clears the deadline when leaving verification', async () => {
      const tx = makeTx([PLUMBING]);

      await change(tx, business(PLUMBING, RUNNING_DEADLINE), PHOTOGRAPHY);

      expect(writtenDeadline(tx)).toBeNull();
      expect(tx.business.count).not.toHaveBeenCalled();
    });

    it('never touches the verification rows themselves', async () => {
      const tx = makeTx([PHOTOGRAPHY], 1);

      await change(tx, business(PHOTOGRAPHY), PLUMBING);

      // The mock carries read methods only; a write would fail on a missing one.
      expect(Object.keys(tx.businessVerification)).toEqual(['findFirst']);
    });
  });

  describe('needs received through the old primary', () => {
    it('copies them to the exposure history before replacing the primary', async () => {
      const tx = makeTx([PHOTOGRAPHY], 1);

      await change(tx, business(PHOTOGRAPHY), PLUMBING);

      expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
      const sql = sqlOf(tx.$executeRaw).replace(/\s+/g, ' ');
      expect(sql).toContain('INSERT INTO need_business_exposures');
      expect(sql).toContain('ON CONFLICT DO NOTHING');
      // The old primary, read off the row before the update below replaces it.
      expect(sql).toContain('JOIN needs n ON n."categoryId" = b."categoryId"');
      // The report's own guard and predicate, bounded by when the old primary started.
      expect(sql).toContain('n."userId" <> b."ownerUserId"');
      expect(sql).toContain('b."primaryCategorySince" IS NULL');
      expect(sql).toContain('FROM business_service_area_history h');
      expect(paramsOf(tx.$executeRaw)).toEqual(['business-1']);
      expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
        tx.business.update.mock.invocationCallOrder[0],
      );
    });

    it('starts the new primary now, so its past needs do not count', async () => {
      const tx = makeTx([PHOTOGRAPHY], 1);

      await change(tx, business(PHOTOGRAPHY), PLUMBING);

      expect(tx.business.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ categoryId: PLUMBING, primaryCategorySince: NOW }),
        }),
      );
    });

    it('copies them when the old primary stays on as an additional category', async () => {
      const tx = makeTx([PLUMBING, ROOFING], 1);

      await change(tx, business(PLUMBING), ROOFING, [PLUMBING]);

      // The report counts the category half against the primary alone.
      expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    });

    it('copies nothing when only additional categories change', async () => {
      const tx = makeTx([PLUMBING, ROOFING]);

      await change(tx, business(PLUMBING), PLUMBING);

      expect(tx.$executeRaw).not.toHaveBeenCalled();
    });

    it('copies nothing when the move is refused', async () => {
      const tx = makeTx([PHOTOGRAPHY], 0);

      await expect(change(tx, business(PHOTOGRAPHY), PLUMBING)).rejects.toBeInstanceOf(
        ConflictException,
      );

      expect(tx.$executeRaw).not.toHaveBeenCalled();
    });
  });
});

describe('resolveRequestedCategories', () => {
  const resolve = (price: number | null, primary: string, additional?: string[]) =>
    resolveRequestedCategories(
      makeTx([]) as unknown as Prisma.TransactionClient,
      { price },
      primary,
      additional,
    );

  it('returns the validated selection', async () => {
    const selection = await resolve(80, PLUMBING, [ROOFING, PLUMBING]);

    expect(selection.primary.id).toBe(PLUMBING);
    expect(selection.categoryIds).toEqual([PLUMBING, ROOFING]);
  });

  it('rejects the selections the move itself would reject', async () => {
    await expect(resolve(80, HOME)).rejects.toThrow('Select a subcategory');
  });

  it('asks for a price before a priced category', async () => {
    await expect(resolve(null, PLUMBING)).rejects.toThrow(
      'Set a price before requesting this category',
    );
  });

  it('lets a priceless business request Realtors', async () => {
    const selection = await resolve(null, REALTORS_CATEGORY_SLUG);

    expect(selection.primary.slug).toBe(REALTORS_CATEGORY_SLUG);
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
