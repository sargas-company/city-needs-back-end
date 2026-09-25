import { BadRequestException } from '@nestjs/common';
import { BusinessVerificationStatus, FileType, User } from '@prisma/client';

import { BusinessService } from '../../src/modules/business/business.service';
import { resolveRequestedCategories } from '../../src/modules/business/change-business-categories';
import { BusinessHoursService } from '../../src/modules/business-hours/business-hours.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { VideoProcessingService } from '../../src/modules/video-processing/video-processing.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { StorageService } from '../../src/storage/storage.service';

jest.mock('../../src/modules/business/change-business-categories');

const resolveMock = jest.mocked(resolveRequestedCategories);

const user = { id: 'user-1' } as User;
const business = { id: 'business-1', categoryId: 'photography', price: 80 };

const selection = (primaryId: string, requiresVerification: boolean, extras: string[] = []) => ({
  primary: { id: primaryId, requiresVerification } as never,
  categoryIds: [primaryId, ...extras],
});

const makeService = () => {
  const create = jest.fn(({ data }: { data: Record<string, unknown> }) =>
    Promise.resolve({ id: 'verification-1', ...data }),
  );
  const tx = {
    business: { findUnique: jest.fn().mockResolvedValue(business) },
    businessVerification: { findFirst: jest.fn().mockResolvedValue(null), create },
    file: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'file-1',
        businessId: business.id,
        type: FileType.BUSINESS_VERIFICATION_DOCUMENT,
      }),
    },
  };
  const prisma = {
    $transaction: jest.fn((fn: (t: typeof tx) => unknown) => Promise.resolve(fn(tx))),
  };
  const service = new BusinessService(
    prisma as unknown as PrismaService,
    {} as BusinessHoursService,
    {} as StorageService,
    {} as VideoProcessingService,
    {} as NotificationsService,
  );
  return { service, tx, create };
};

describe('BusinessService.submitVerification — requested category', () => {
  beforeEach(() => resolveMock.mockReset());

  it('sends a plain verification without one', async () => {
    const { service, create } = makeService();

    const result = await service.submitVerification(user, { verificationFileId: 'file-1' });

    expect(resolveMock).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        status: BusinessVerificationStatus.PENDING,
        requestedCategoryId: null,
        requestedAdditionalCategoryIds: [],
      }),
    });
    expect(result.requestedCategoryId).toBeNull();
  });

  it('stores the validated category with the request', async () => {
    const { service, tx, create } = makeService();
    resolveMock.mockResolvedValue(selection('plumbing', true, ['roofing']));

    const result = await service.submitVerification(user, {
      verificationFileId: 'file-1',
      requestedCategoryId: 'plumbing',
      requestedAdditionalCategoryIds: ['roofing', 'plumbing'],
    });

    expect(resolveMock).toHaveBeenCalledWith(tx, business, 'plumbing', ['roofing', 'plumbing']);
    // Stored as normalized by the validation, not as sent.
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        requestedCategoryId: 'plumbing',
        requestedAdditionalCategoryIds: ['roofing'],
      }),
    });
    expect(result).toMatchObject({
      requestedCategoryId: 'plumbing',
      requestedAdditionalCategoryIds: ['roofing'],
    });
  });

  it.each([
    ['the current category', 'photography', false, 'The business is already in this category'],
    [
      'a category without verification',
      'videography',
      false,
      'This category does not require verification',
    ],
  ])('refuses %s', async (_label, categoryId, requiresVerification, message) => {
    const { service, create } = makeService();
    resolveMock.mockResolvedValue(selection(categoryId, requiresVerification));

    const error = await service
      .submitVerification(user, { verificationFileId: 'file-1', requestedCategoryId: categoryId })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as Error).message).toBe(message);
    expect(create).not.toHaveBeenCalled();
  });

  it('passes on a validation error and sends nothing', async () => {
    const { service, create } = makeService();
    resolveMock.mockRejectedValue(
      new BadRequestException('Set a price before requesting this category'),
    );

    await expect(
      service.submitVerification(user, {
        verificationFileId: 'file-1',
        requestedCategoryId: 'plumbing',
      }),
    ).rejects.toThrow('Set a price before requesting this category');
    expect(create).not.toHaveBeenCalled();
  });
});
