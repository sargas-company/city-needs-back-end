import { BadRequestException } from '@nestjs/common';
import { Business, ServiceAreaType, User } from '@prisma/client';

import { BusinessService } from '../../src/modules/business/business.service';
import { changeBusinessCategories } from '../../src/modules/business/change-business-categories';
import { BusinessHoursService } from '../../src/modules/business-hours/business-hours.service';
import { REALTORS_CATEGORY_SLUG } from '../../src/modules/categories/categories.constants';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { VideoProcessingService } from '../../src/modules/video-processing/video-processing.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { StorageService } from '../../src/storage/storage.service';

jest.mock('../../src/modules/business/change-business-categories');

const changeMock = jest.mocked(changeBusinessCategories);

const user = { id: 'user-1' } as User;

const makeBusiness = (overrides: Partial<Business> = {}) =>
  ({
    id: 'business-1',
    name: 'Pipes & Co',
    categoryId: 'plumbing',
    price: 80,
    verificationGraceDeadlineAt: null,
    serviceAreaType: ServiceAreaType.RADIUS,
    serviceRadiusKm: 20,
    acceptsLongDistance: false,
    ...overrides,
  }) as Business;

const categoryChange = (primaryId: string, slug: string, extras: string[], changed = true) => ({
  primary: { id: primaryId, slug } as never,
  categoryIds: [primaryId, ...extras],
  changed,
  verificationWaived: false,
});

const makeService = (business: Business, links: string[] = [business.categoryId]) => {
  // Stateful like the real row: the profile update runs after the category helper wrote to it.
  let row: Business = { ...business };
  const update = jest.fn(({ data }: { data: Partial<Business> }) => {
    row = { ...row, ...data };
    return Promise.resolve(row);
  });
  const tx = { business: { update } };
  const prisma = {
    business: { findUnique: jest.fn().mockResolvedValue(business) },
    category: { findUnique: jest.fn().mockResolvedValue({ slug: 'plumbing' }) },
    businessCategory: {
      findMany: jest.fn().mockResolvedValue(links.map((categoryId) => ({ categoryId }))),
    },
    $transaction: jest.fn((fn: (t: typeof tx) => unknown) => Promise.resolve(fn(tx))),
  };
  const rematch = jest.fn().mockResolvedValue(undefined);
  const service = new BusinessService(
    prisma as unknown as PrismaService,
    {} as BusinessHoursService,
    {} as StorageService,
    {} as VideoProcessingService,
    { rematchBusinessNow: rematch } as unknown as NotificationsService,
  );

  // The helper would write the new primary itself; mirror that so the response reads it back.
  changeMock.mockImplementation(async (_tx, _business, primaryId, extras = []) => {
    await update({ data: { categoryId: primaryId } });
    return categoryChange(primaryId, primaryId, [...extras]);
  });

  return { service, prisma, tx, update, rematch };
};

describe('BusinessService.updateProfile — category change', () => {
  beforeEach(() => changeMock.mockReset());

  it('hands the change to the shared helper inside the transaction', async () => {
    const business = makeBusiness();
    const { service, tx } = makeService(business);

    await service.updateProfile(user, { categoryId: 'roofing', additionalCategoryIds: ['siding'] });

    expect(changeMock).toHaveBeenCalledWith(tx, business, 'roofing', ['siding']);
  });

  it('keeps the current main category when only additional categories are sent', async () => {
    const business = makeBusiness();
    const { service } = makeService(business);

    await service.updateProfile(user, { additionalCategoryIds: ['roofing'] });

    expect(changeMock).toHaveBeenCalledWith(expect.anything(), business, 'plumbing', ['roofing']);
  });

  it('leaves categories alone when neither field is sent', async () => {
    const { service } = makeService(makeBusiness());

    await service.updateProfile(user, { phone: '+15550000000' });

    expect(changeMock).not.toHaveBeenCalled();
  });

  it('returns the new main and additional categories', async () => {
    const { service } = makeService(makeBusiness());

    const result = await service.updateProfile(user, {
      categoryId: 'roofing',
      additionalCategoryIds: ['siding'],
    });

    expect(result.categoryId).toBe('roofing');
    expect(result.additionalCategoryIds).toEqual(['siding']);
  });

  it('reads the additional categories back when the save leaves them alone', async () => {
    const { service } = makeService(makeBusiness(), ['plumbing', 'roofing']);

    const result = await service.updateProfile(user, { phone: '+15550000000' });

    expect(result.categoryId).toBe('plumbing');
    expect(result.additionalCategoryIds).toEqual(['roofing']);
  });

  describe('need rematch', () => {
    it('rematches after a real change', async () => {
      const { service, rematch } = makeService(makeBusiness());

      await service.updateProfile(user, { categoryId: 'roofing' });

      // Needs of the new categories are news to the owner: pushed, within the shared budget.
      expect(rematch).toHaveBeenCalledWith('business-1', {
        notifyNewMatches: true,
        notifyCategoryMatches: true,
      });
    });

    it('rematches nothing when the selection repeats the current one', async () => {
      const { service, rematch } = makeService(makeBusiness());
      changeMock.mockResolvedValue(categoryChange('plumbing', 'plumbing', [], false));

      await service.updateProfile(user, { categoryId: 'plumbing' });

      expect(rematch).not.toHaveBeenCalled();
    });

    it('rematches once when the name and the category change together', async () => {
      const { service, rematch } = makeService(makeBusiness());

      await service.updateProfile(user, { name: 'Roofs & Co', categoryId: 'roofing' });

      expect(rematch).toHaveBeenCalledTimes(1);
      expect(rematch).toHaveBeenCalledWith('business-1', {
        notifyNewMatches: true,
        notifyCategoryMatches: true,
      });
    });
  });

  describe('realtor price rule', () => {
    it('requires a price when a priceless realtor moves to a priced category', async () => {
      const { service, update, rematch } = makeService(
        makeBusiness({ categoryId: 'realtor', price: null }),
      );

      await expect(service.updateProfile(user, { categoryId: 'plumbing' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      // Thrown before the profile update, so the transaction rolls the category change back.
      expect(update).toHaveBeenCalledTimes(1);
      expect(rematch).not.toHaveBeenCalled();
    });

    it('accepts the move when the price comes in the same request', async () => {
      const { service } = makeService(makeBusiness({ categoryId: 'realtor', price: null }));

      const result = await service.updateProfile(user, { categoryId: 'plumbing', price: 90 });

      expect(result.price).toBe(90);
    });

    it('lets a business moving into Realtors drop its price', async () => {
      const { service } = makeService(makeBusiness());
      changeMock.mockResolvedValue(categoryChange('realtor', REALTORS_CATEGORY_SLUG, []));

      const result = await service.updateProfile(user, { categoryId: 'realtor', price: null });

      expect(result.price).toBeNull();
    });

    it('checks the dropped price against the new category, not the old one', async () => {
      const { service, prisma } = makeService(makeBusiness({ categoryId: 'realtor', price: null }));

      await expect(
        service.updateProfile(user, { categoryId: 'plumbing', price: null }),
      ).rejects.toThrow('Price is required');
      expect(prisma.category.findUnique).not.toHaveBeenCalled();
    });
  });
});
