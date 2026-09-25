import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { BusinessStatus, BusinessVerificationStatus, NotificationType } from '@prisma/client';

import { AdminService } from '../../src/modules/admin/admin.service';
import {
  changeBusinessCategories,
  resolveRequestedCategories,
} from '../../src/modules/business/change-business-categories';
import { LaunchProgramService } from '../../src/modules/launch-program/launch-program.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { PrismaService } from '../../src/prisma/prisma.service';

jest.mock('../../src/modules/business/change-business-categories');

const changeMock = jest.mocked(changeBusinessCategories);
const resolveMock = jest.mocked(resolveRequestedCategories);

const VERIFICATION_ID = 'verification-1';
const ADMIN_ID = 'admin-1';
const OWNER_ID = 'owner-1';

const business = {
  id: 'business-1',
  ownerUserId: OWNER_ID,
  status: BusinessStatus.ACTIVE,
  categoryId: 'photography',
  verificationGraceDeadlineAt: null,
  price: 80,
};

const verification = (overrides: Record<string, unknown> = {}) => ({
  id: VERIFICATION_ID,
  businessId: business.id,
  status: BusinessVerificationStatus.PENDING,
  requestedCategoryId: null,
  requestedAdditionalCategoryIds: [],
  business,
  ...overrides,
});

describe('AdminService.approveVerification', () => {
  let service: AdminService;
  let prisma: any;
  let notifications: { sendToUser: jest.Mock; queueBusinessRematch: jest.Mock };

  beforeEach(async () => {
    changeMock.mockReset();
    resolveMock.mockReset();

    prisma = {
      $transaction: jest.fn((cb) => cb(prisma)),
      businessVerification: { findUnique: jest.fn(), update: jest.fn() },
      business: { update: jest.fn() },
      user: { findFirst: jest.fn().mockResolvedValue({ id: OWNER_ID, onboardingStep: null }) },
      category: { findUnique: jest.fn().mockResolvedValue({ title: 'Plumbing' }) },
    };
    notifications = {
      sendToUser: jest.fn().mockResolvedValue(undefined),
      queueBusinessRematch: jest.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdminService,
        { provide: PrismaService, useValue: prisma },
        { provide: LaunchProgramService, useValue: {} },
        { provide: NotificationsService, useValue: notifications },
      ],
    }).compile();

    service = module.get(AdminService);
  });

  describe('without a requested category', () => {
    beforeEach(() => prisma.businessVerification.findUnique.mockResolvedValue(verification()));

    it('approves and leaves the categories alone', async () => {
      const result = await service.approveVerification(VERIFICATION_ID, ADMIN_ID);

      expect(result).toEqual({
        verificationId: VERIFICATION_ID,
        verificationStatus: BusinessVerificationStatus.APPROVED,
        businessId: business.id,
        businessStatus: BusinessStatus.ACTIVE,
        requestedCategoryApplied: null,
      });
      expect(changeMock).not.toHaveBeenCalled();
      expect(notifications.queueBusinessRematch).toHaveBeenCalledWith(business.id, {
        notifyNewMatches: false,
      });
    });

    it('pushes the approval to the owner', async () => {
      await service.approveVerification(VERIFICATION_ID, ADMIN_ID);

      expect(notifications.sendToUser).toHaveBeenCalledWith({
        userId: OWNER_ID,
        type: NotificationType.BUSINESS_VERIFICATION_APPROVED,
        data: { businessId: business.id, verificationId: VERIFICATION_ID },
      });
    });
  });

  describe('with a requested category', () => {
    beforeEach(() =>
      prisma.businessVerification.findUnique.mockResolvedValue(
        verification({
          requestedCategoryId: 'plumbing',
          requestedAdditionalCategoryIds: ['roofing'],
        }),
      ),
    );

    it('moves the business there after approving, inside the same transaction', async () => {
      changeMock.mockResolvedValue({ changed: true } as never);

      const result = await service.approveVerification(VERIFICATION_ID, ADMIN_ID);

      expect(resolveMock).toHaveBeenCalledWith(prisma, business, 'plumbing', ['roofing']);
      // No admin bypass: the approval written just before is what lets the business in.
      expect(changeMock).toHaveBeenCalledWith(prisma, business, 'plumbing', ['roofing']);
      expect(prisma.businessVerification.update.mock.invocationCallOrder[0]).toBeLessThan(
        changeMock.mock.invocationCallOrder[0],
      );
      expect(result.requestedCategoryApplied).toBe(true);
    });

    it('rematches with pushes about the new categories', async () => {
      changeMock.mockResolvedValue({ changed: true } as never);

      await service.approveVerification(VERIFICATION_ID, ADMIN_ID);

      expect(notifications.queueBusinessRematch).toHaveBeenCalledWith(business.id, {
        notifyNewMatches: true,
        notifyCategoryMatches: true,
      });
    });

    it('names the new category in the push', async () => {
      changeMock.mockResolvedValue({ changed: true } as never);

      await service.approveVerification(VERIFICATION_ID, ADMIN_ID);

      expect(notifications.sendToUser).toHaveBeenCalledWith({
        userId: OWNER_ID,
        type: NotificationType.BUSINESS_VERIFICATION_APPROVED,
        data: { businessId: business.id, verificationId: VERIFICATION_ID, categoryId: 'plumbing' },
        body: 'Your business verification has been approved. Your business is now listed in Plumbing.',
      });
    });

    it('still approves when the request no longer fits, leaving the business where it is', async () => {
      resolveMock.mockRejectedValue(new BadRequestException('Category is not available'));

      const result = await service.approveVerification(VERIFICATION_ID, ADMIN_ID);

      expect(result.verificationStatus).toBe(BusinessVerificationStatus.APPROVED);
      expect(result.requestedCategoryApplied).toBe(false);
      expect(changeMock).not.toHaveBeenCalled();
      expect(notifications.sendToUser).toHaveBeenCalledWith(
        expect.not.objectContaining({ body: expect.anything() }),
      );
      expect(notifications.queueBusinessRematch).toHaveBeenCalledWith(business.id, {
        notifyNewMatches: false,
      });
    });

    it('fails the approval on anything but a validation error', async () => {
      resolveMock.mockRejectedValue(new Error('db down'));

      await expect(service.approveVerification(VERIFICATION_ID, ADMIN_ID)).rejects.toThrow(
        'db down',
      );
      expect(notifications.sendToUser).not.toHaveBeenCalled();
    });
  });
});
