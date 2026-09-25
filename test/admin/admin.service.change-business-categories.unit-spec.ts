import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { BusinessStatus } from '@prisma/client';

import { AdminService } from '../../src/modules/admin/admin.service';
import { changeBusinessCategories } from '../../src/modules/business/change-business-categories';
import { LaunchProgramService } from '../../src/modules/launch-program/launch-program.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { PrismaService } from '../../src/prisma/prisma.service';

jest.mock('../../src/modules/business/change-business-categories');

const changeMock = jest.mocked(changeBusinessCategories);

const ADMIN_ID = 'admin-1';

const business = {
  id: 'business-1',
  categoryId: 'photography',
  price: 80 as number | null,
  status: BusinessStatus.ACTIVE as BusinessStatus,
  owner: { id: 'owner-1', onboardingStep: null as number | null },
};

const change = (
  overrides: { changed?: boolean; slug?: string; verificationWaived?: boolean } = {},
) =>
  ({
    primary: { id: 'plumbing', slug: overrides.slug ?? 'plumbing' },
    categoryIds: ['plumbing'],
    changed: overrides.changed ?? true,
    verificationWaived: overrides.verificationWaived ?? false,
  }) as never;

describe('AdminService.changeBusinessCategories', () => {
  let service: AdminService;
  let prisma: any;
  let notifications: { queueBusinessRematch: jest.Mock };
  let launchProgram: { activateBusinessIfNeeded: jest.Mock };
  const detail = { id: business.id };

  beforeEach(async () => {
    changeMock.mockReset();

    prisma = {
      $transaction: jest.fn((cb) => cb(prisma)),
      business: { findUnique: jest.fn().mockResolvedValue(business), update: jest.fn() },
      user: { update: jest.fn() },
    };
    notifications = { queueBusinessRematch: jest.fn().mockResolvedValue(undefined) };
    launchProgram = { activateBusinessIfNeeded: jest.fn().mockResolvedValue(undefined) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdminService,
        { provide: PrismaService, useValue: prisma },
        { provide: LaunchProgramService, useValue: launchProgram },
        { provide: NotificationsService, useValue: notifications },
      ],
    }).compile();

    service = module.get(AdminService);
    jest.spyOn(service, 'getBusiness').mockResolvedValue(detail as never);
  });

  it('moves the business as the admin and returns its details', async () => {
    changeMock.mockResolvedValue(change());

    const result = await service.changeBusinessCategories(
      business.id,
      { categoryId: 'plumbing', additionalCategoryIds: ['roofing'] },
      ADMIN_ID,
    );

    expect(changeMock).toHaveBeenCalledWith(prisma, business, 'plumbing', ['roofing'], {
      adminUserId: ADMIN_ID,
    });
    expect(result).toBe(detail);
  });

  describe('after a waiver', () => {
    it.each([BusinessStatus.PENDING, BusinessStatus.REJECTED])(
      'activates a %s business that finished onboarding',
      async (status) => {
        prisma.business.findUnique.mockResolvedValue({ ...business, status });
        changeMock.mockResolvedValue(change({ verificationWaived: true }));

        await service.changeBusinessCategories(business.id, { categoryId: 'plumbing' }, ADMIN_ID);

        expect(prisma.business.update).toHaveBeenCalledWith({
          where: { id: business.id },
          data: { status: BusinessStatus.ACTIVE },
        });
        expect(prisma.user.update).not.toHaveBeenCalled();
      },
    );

    it('finishes onboarding stopped on the verification step, as an approval does', async () => {
      prisma.business.findUnique.mockResolvedValue({
        ...business,
        status: BusinessStatus.PENDING,
        owner: { id: 'owner-1', onboardingStep: 4 },
      });
      changeMock.mockResolvedValue(change({ verificationWaived: true }));

      await service.changeBusinessCategories(business.id, { categoryId: 'plumbing' }, ADMIN_ID);

      expect(prisma.business.update).toHaveBeenCalledWith({
        where: { id: business.id },
        data: { status: BusinessStatus.ACTIVE },
      });
      expect(launchProgram.activateBusinessIfNeeded).toHaveBeenCalledWith(prisma, business.id);
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'owner-1' },
        data: { onboardingStep: null },
      });
    });

    it('leaves a business still on an earlier onboarding step alone', async () => {
      prisma.business.findUnique.mockResolvedValue({
        ...business,
        status: BusinessStatus.PENDING,
        owner: { id: 'owner-1', onboardingStep: 2 },
      });
      changeMock.mockResolvedValue(change({ verificationWaived: true }));

      await service.changeBusinessCategories(business.id, { categoryId: 'plumbing' }, ADMIN_ID);

      expect(prisma.business.update).not.toHaveBeenCalled();
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('keeps a suspended business suspended', async () => {
      prisma.business.findUnique.mockResolvedValue({
        ...business,
        status: BusinessStatus.SUSPENDED,
      });
      changeMock.mockResolvedValue(change({ verificationWaived: true }));

      await service.changeBusinessCategories(business.id, { categoryId: 'plumbing' }, ADMIN_ID);

      expect(prisma.business.update).not.toHaveBeenCalled();
    });

    it('changes no status without a waiver', async () => {
      prisma.business.findUnique.mockResolvedValue({ ...business, status: BusinessStatus.PENDING });
      changeMock.mockResolvedValue(change());

      await service.changeBusinessCategories(business.id, { categoryId: 'plumbing' }, ADMIN_ID);

      expect(prisma.business.update).not.toHaveBeenCalled();
    });
  });

  it('rematches with pushes about the new categories after a move', async () => {
    changeMock.mockResolvedValue(change());

    await service.changeBusinessCategories(business.id, { categoryId: 'plumbing' }, ADMIN_ID);

    expect(notifications.queueBusinessRematch).toHaveBeenCalledWith(business.id, {
      notifyNewMatches: true,
      notifyCategoryMatches: true,
    });
  });

  it('does not rematch when the selection is the current one', async () => {
    changeMock.mockResolvedValue(change({ changed: false }));

    await service.changeBusinessCategories(business.id, { categoryId: 'photography' }, ADMIN_ID);

    expect(notifications.queueBusinessRematch).not.toHaveBeenCalled();
  });

  it('refuses to move a business without a price out of Realtor', async () => {
    prisma.business.findUnique.mockResolvedValue({ ...business, price: null });
    changeMock.mockResolvedValue(change());

    await expect(
      service.changeBusinessCategories(business.id, { categoryId: 'plumbing' }, ADMIN_ID),
    ).rejects.toThrow(BadRequestException);
    expect(notifications.queueBusinessRematch).not.toHaveBeenCalled();
  });

  it('lets a business without a price stay in Realtor', async () => {
    prisma.business.findUnique.mockResolvedValue({ ...business, price: null });
    changeMock.mockResolvedValue(change({ slug: 'realtors' }));

    await expect(
      service.changeBusinessCategories(business.id, { categoryId: 'realtors' }, ADMIN_ID),
    ).resolves.toBe(detail);
  });

  it('404s on an unknown business', async () => {
    prisma.business.findUnique.mockResolvedValue(null);

    await expect(
      service.changeBusinessCategories('missing', { categoryId: 'plumbing' }, ADMIN_ID),
    ).rejects.toThrow(NotFoundException);
    expect(changeMock).not.toHaveBeenCalled();
  });
});
