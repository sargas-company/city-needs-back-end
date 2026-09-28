import { BadRequestException } from '@nestjs/common';
import { User, UserRole, UserStatus } from '@prisma/client';

import { BusinessHoursService } from '../../src/modules/business-hours/business-hours.service';
import { LaunchProgramService } from '../../src/modules/launch-program/launch-program.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { OnboardingService } from '../../src/modules/onboarding/onboarding.service';
import { OnboardingAction } from '../../src/modules/onboarding/types/onboarding.types';
import { UploadSessionsService } from '../../src/modules/upload-sessions/upload-sessions.service';
import { PrismaService } from '../../src/prisma/prisma.service';

const HOME = 'home';
const PLUMBING = 'plumbing';
const ROOFING = 'roofing';
const REAL_ESTATE = 'real-estate';
const REALTOR = 'realtor';

const CATEGORIES = [
  { id: HOME, parentId: null, children: 2 },
  { id: PLUMBING, parentId: HOME, children: 0 },
  { id: ROOFING, parentId: HOME, children: 0 },
  { id: REAL_ESTATE, parentId: null, children: 1 },
  { id: REALTOR, parentId: REAL_ESTATE, children: 0 },
].map(({ children, ...row }) => ({
  ...row,
  slug: row.id,
  isSelectable: true,
  requiresVerification: row.parentId === HOME,
  gracePeriodHours: 48,
  _count: { children },
}));

const makePrisma = () => {
  const prisma = {
    user: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'user-1',
        role: UserRole.BUSINESS_OWNER,
        status: UserStatus.ACTIVE,
        onboardingStep: 1,
        address: null,
        business: null,
      }),
      update: jest.fn().mockResolvedValue({}),
    },
    category: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(CATEGORIES.find((c) => c.id === where.id) ?? null),
      ),
      findMany: jest.fn(({ where }: { where: { id: { in: string[] } } }) =>
        Promise.resolve(CATEGORIES.filter((c) => where.id.in.includes(c.id))),
      ),
    },
    business: {
      create: jest.fn().mockResolvedValue({
        id: 'business-1',
        serviceAreaType: 'RADIUS',
        serviceRadiusKm: 25,
        createdAt: new Date('2026-09-01T00:00:00Z'),
      }),
    },
    businessCategory: { createMany: jest.fn().mockResolvedValue({ count: 0 }) },
    businessServiceAreaHistory: { create: jest.fn().mockResolvedValue({}) },
    $transaction: jest.fn(),
  };

  prisma.$transaction.mockImplementation((fn: (tx: typeof prisma) => unknown) => fn(prisma));

  return prisma;
};

const makeService = (prisma: ReturnType<typeof makePrisma>) =>
  new OnboardingService(
    prisma as unknown as PrismaService,
    {} as UploadSessionsService,
    {} as BusinessHoursService,
    {} as LaunchProgramService,
    {} as NotificationsService,
  );

const submitProfile = (
  prisma: ReturnType<typeof makePrisma>,
  categories: { categoryId: string; additionalCategoryIds?: string[] },
) =>
  makeService(prisma).submit({ authExternalId: 'firebase-uid' } as User, {
    action: OnboardingAction.BUSINESS_PROFILE,
    payload: {
      name: 'Pipes & Co',
      description: 'We fix pipes',
      phone: '13065551234',
      email: 'hello@pipes.co',
      price: 50,
      ...categories,
    },
  });

describe('OnboardingService BUSINESS_PROFILE categories', () => {
  it('stores the main subcategory on the business and duplicates it in business_categories', async () => {
    const prisma = makePrisma();

    await submitProfile(prisma, { categoryId: PLUMBING });

    expect(prisma.business.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ categoryId: PLUMBING }),
    });
    expect(prisma.businessCategory.createMany).toHaveBeenCalledWith({
      data: [{ businessId: 'business-1', categoryId: PLUMBING }],
    });
  });

  it('adds sibling subcategories, dropping duplicates and the main one', async () => {
    const prisma = makePrisma();

    await submitProfile(prisma, {
      categoryId: PLUMBING,
      additionalCategoryIds: [ROOFING, PLUMBING, ROOFING],
    });

    expect(prisma.businessCategory.createMany).toHaveBeenCalledWith({
      data: [
        { businessId: 'business-1', categoryId: PLUMBING },
        { businessId: 'business-1', categoryId: ROOFING },
      ],
    });
  });

  it('takes verification from the main category, not the additional ones', async () => {
    const prisma = makePrisma();

    await submitProfile(prisma, { categoryId: PLUMBING, additionalCategoryIds: [ROOFING] });

    const { data } = prisma.business.create.mock.calls[0][0] as {
      data: { verificationGraceDeadlineAt: Date | null };
    };
    expect(data.verificationGraceDeadlineAt).toBeInstanceOf(Date);
  });

  it.each([
    ['a category with subcategories', { categoryId: HOME }, 'Select a subcategory'],
    [
      'an additional subcategory from another section',
      { categoryId: PLUMBING, additionalCategoryIds: [REALTOR] },
      'Additional categories must belong to the same category as the main one',
    ],
  ])('rejects %s without creating the business', async (_, categories, message) => {
    const prisma = makePrisma();

    const error = await submitProfile(prisma, categories).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as Error).message).toBe(message);
    expect(prisma.business.create).not.toHaveBeenCalled();
    expect(prisma.businessCategory.createMany).not.toHaveBeenCalled();
  });

  it('rejects a malformed additionalCategoryIds payload', async () => {
    const prisma = makePrisma();

    const error = await submitProfile(prisma, {
      categoryId: PLUMBING,
      additionalCategoryIds: 'roofing' as unknown as string[],
    }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect(prisma.category.findUnique).not.toHaveBeenCalled();
  });
});

describe('OnboardingService BUSINESS_PROFILE phone', () => {
  const submitWithPhone = (prisma: ReturnType<typeof makePrisma>, phone: string) =>
    makeService(prisma).submit({ authExternalId: 'firebase-uid' } as User, {
      action: OnboardingAction.BUSINESS_PROFILE,
      payload: {
        name: 'Pipes & Co',
        description: 'We fix pipes',
        phone,
        email: 'hello@pipes.co',
        price: 50,
        categoryId: PLUMBING,
      },
    });

  it.each([
    ['blank', '     '],
    ['empty', ''],
    ['formatted', '+1 (306) 555-1234'],
    ['too short', '306555123'],
    ['too long', '1234567890123456'],
  ])('rejects a %s phone without creating the business', async (_label, phone) => {
    const prisma = makePrisma();

    const error = await submitWithPhone(prisma, phone).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect(prisma.business.create).not.toHaveBeenCalled();
  });

  it('accepts 10-15 digits', async () => {
    const prisma = makePrisma();

    await submitWithPhone(prisma, '13065551234');

    expect(prisma.business.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ phone: '13065551234' }),
    });
  });
});
