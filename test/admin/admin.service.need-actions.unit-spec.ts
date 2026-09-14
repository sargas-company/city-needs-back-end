import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { NeedAdminAction, NeedStatus, OfferStatus, Prisma } from '@prisma/client';

import { AdminService } from '../../src/modules/admin/admin.service';
import { LaunchProgramService } from '../../src/modules/launch-program/launch-program.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { PrismaService } from '../../src/prisma/prisma.service';

const NEED_ID = 'need-test-123';
const ADMIN_USER_ID = 'admin-user-456';
const NEED_AUTHOR_ID = 'need-author-uuid';
const AUDITED_AT = new Date('2026-09-01T12:00:00.000Z');

describe('AdminService — Need Actions & Audit Log', () => {
  let service: AdminService;
  let prisma: any;
  let notificationsService: any;

  beforeEach(async () => {
    prisma = {
      $transaction: jest.fn((cb) => cb(prisma)),
      need: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      category: {
        findUnique: jest.fn(),
      },
      offer: {
        updateMany: jest.fn(),
      },
      needAuditLog: {
        create: jest.fn(),
        findMany: jest.fn(),
        findFirst: jest.fn(),
      },
    };

    notificationsService = {
      sendNeedCreatedNotification: jest.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdminService,
        { provide: PrismaService, useValue: prisma },
        { provide: LaunchProgramService, useValue: {} },
        { provide: NotificationsService, useValue: notificationsService },
      ],
    }).compile();

    service = module.get<AdminService>(AdminService);
  });

  describe('adminCorrectNeedCategory', () => {
    it('should update category and write audit log with diff metadata', async () => {
      prisma.need.findUnique.mockResolvedValue({
        status: NeedStatus.OPEN,
        categoryId: 'cat-old',
        category: { title: 'Old Category' },
      });
      prisma.category.findUnique.mockResolvedValue({
        id: 'cat-new',
        title: 'New Category',
      });
      prisma.needAuditLog.create.mockResolvedValue({
        createdAt: AUDITED_AT,
      });

      const result = await service.adminCorrectNeedCategory(NEED_ID, 'cat-new', ADMIN_USER_ID);

      expect(prisma.need.update).toHaveBeenCalledWith({
        where: { id: NEED_ID },
        data: { categoryId: 'cat-new' },
      });
      expect(prisma.needAuditLog.create).toHaveBeenCalledWith({
        data: {
          needId: NEED_ID,
          adminUserId: ADMIN_USER_ID,
          action: NeedAdminAction.CORRECT_CATEGORY,
          meta: {
            fromCategoryId: 'cat-old',
            fromCategoryTitle: 'Old Category',
            toCategoryId: 'cat-new',
            toCategoryTitle: 'New Category',
          },
        },
      });
      expect(result).toEqual({
        needId: NEED_ID,
        action: NeedAdminAction.CORRECT_CATEGORY,
        status: NeedStatus.OPEN,
        auditedAt: AUDITED_AT.toISOString(),
      });
    });

    it('should throw NotFoundException if need is not found', async () => {
      prisma.need.findUnique.mockResolvedValue(null);

      await expect(
        service.adminCorrectNeedCategory(NEED_ID, 'cat-new', ADMIN_USER_ID),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException if target category does not exist', async () => {
      prisma.need.findUnique.mockResolvedValue({
        status: NeedStatus.OPEN,
        categoryId: 'cat-old',
        category: { title: 'Old Category' },
      });
      prisma.category.findUnique.mockResolvedValue(null);

      await expect(
        service.adminCorrectNeedCategory(NEED_ID, 'cat-nonexistent', ADMIN_USER_ID),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException if need is already in the target category', async () => {
      prisma.need.findUnique.mockResolvedValue({
        status: NeedStatus.OPEN,
        categoryId: 'cat-same',
        category: { title: 'Same Category' },
      });
      prisma.category.findUnique.mockResolvedValue({
        id: 'cat-same',
        title: 'Same Category',
      });

      await expect(
        service.adminCorrectNeedCategory(NEED_ID, 'cat-same', ADMIN_USER_ID),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('adminRerunMatching', () => {
    it('should dispatch matching notification and create audit log', async () => {
      prisma.need.findUnique.mockResolvedValue({
        status: NeedStatus.OPEN,
        lat: 52.13,
        lng: -106.67,
        categoryId: 'cat-1',
        userId: NEED_AUTHOR_ID,
      });
      prisma.needAuditLog.create.mockResolvedValue({
        createdAt: AUDITED_AT,
      });

      const result = await service.adminRerunMatching(NEED_ID, ADMIN_USER_ID);

      expect(notificationsService.sendNeedCreatedNotification).toHaveBeenCalledWith({
        needId: NEED_ID,
        lat: 52.13,
        lng: -106.67,
        categoryId: 'cat-1',
        // Travels with the job so the author's own business is left out of the fan-out.
        authorUserId: NEED_AUTHOR_ID,
      });
      expect(prisma.needAuditLog.create).toHaveBeenCalledWith({
        data: {
          needId: NEED_ID,
          adminUserId: ADMIN_USER_ID,
          action: NeedAdminAction.RERUN_MATCHING,
          meta: Prisma.DbNull,
        },
      });
      expect(result.action).toBe(NeedAdminAction.RERUN_MATCHING);
    });

    it('should throw BadRequestException if need is not in OPEN or MATCHED status', async () => {
      prisma.need.findUnique.mockResolvedValue({
        status: NeedStatus.COMPLETED,
        lat: 52.13,
        lng: -106.67,
        categoryId: 'cat-1',
      });

      await expect(service.adminRerunMatching(NEED_ID, ADMIN_USER_ID)).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('adminResendNotifications', () => {
    it('should dispatch notifications and create audit log', async () => {
      prisma.need.findUnique.mockResolvedValue({
        status: NeedStatus.MATCHED,
        lat: 52.13,
        lng: -106.67,
        categoryId: 'cat-1',
        userId: NEED_AUTHOR_ID,
      });
      prisma.needAuditLog.create.mockResolvedValue({
        createdAt: AUDITED_AT,
      });

      const result = await service.adminResendNotifications(NEED_ID, ADMIN_USER_ID);

      expect(notificationsService.sendNeedCreatedNotification).toHaveBeenCalledWith({
        needId: NEED_ID,
        lat: 52.13,
        lng: -106.67,
        categoryId: 'cat-1',
        // Travels with the job so the author's own business is left out of the fan-out.
        authorUserId: NEED_AUTHOR_ID,
      });
      expect(prisma.needAuditLog.create).toHaveBeenCalledWith({
        data: {
          needId: NEED_ID,
          adminUserId: ADMIN_USER_ID,
          action: NeedAdminAction.RESEND_NOTIFICATIONS,
          meta: Prisma.DbNull,
        },
      });
      expect(result.action).toBe(NeedAdminAction.RESEND_NOTIFICATIONS);
    });
  });

  describe('adminCloseNeed', () => {
    it('should update status to COMPLETED and record audit log with reason', async () => {
      prisma.need.findUnique.mockResolvedValue({
        status: NeedStatus.IN_PROGRESS,
      });
      prisma.needAuditLog.create.mockResolvedValue({
        createdAt: AUDITED_AT,
      });

      const result = await service.adminCloseNeed(NEED_ID, ADMIN_USER_ID, 'Fulfilled offline');

      expect(prisma.need.update).toHaveBeenCalledWith({
        where: { id: NEED_ID },
        data: { status: NeedStatus.COMPLETED, closedAt: expect.any(Date) },
      });
      expect(prisma.needAuditLog.create).toHaveBeenCalledWith({
        data: {
          needId: NEED_ID,
          adminUserId: ADMIN_USER_ID,
          action: NeedAdminAction.CLOSE,
          meta: { reason: 'Fulfilled offline' },
        },
      });
      expect(result.status).toBe(NeedStatus.COMPLETED);
    });

    it('should reject closure if need is already CANCELLED', async () => {
      prisma.need.findUnique.mockResolvedValue({
        status: NeedStatus.CANCELLED,
      });

      await expect(service.adminCloseNeed(NEED_ID, ADMIN_USER_ID)).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('adminCancelNeed', () => {
    it('should update status to CANCELLED, reject active offers and record audit log', async () => {
      prisma.need.findUnique.mockResolvedValue({
        status: NeedStatus.OPEN,
      });
      prisma.needAuditLog.create.mockResolvedValue({
        createdAt: AUDITED_AT,
      });

      const result = await service.adminCancelNeed(NEED_ID, ADMIN_USER_ID, 'User requested cancel');

      expect(prisma.need.update).toHaveBeenCalledWith({
        where: { id: NEED_ID },
        data: { status: NeedStatus.CANCELLED, closedAt: expect.any(Date) },
      });
      expect(prisma.offer.updateMany).toHaveBeenCalledWith({
        where: { needId: NEED_ID, status: OfferStatus.ACTIVE },
        data: { status: OfferStatus.REJECTED },
      });
      expect(result.status).toBe(NeedStatus.CANCELLED);
    });
  });

  describe('adminArchiveNeed', () => {
    it('should update status to ARCHIVED for a completed need and write audit log', async () => {
      prisma.need.findUnique.mockResolvedValue({
        status: NeedStatus.COMPLETED,
      });
      prisma.needAuditLog.create.mockResolvedValue({
        createdAt: AUDITED_AT,
      });

      const result = await service.adminArchiveNeed(NEED_ID, ADMIN_USER_ID, 'Old completed need');

      expect(prisma.need.update).toHaveBeenCalledWith({
        where: { id: NEED_ID },
        data: { status: NeedStatus.ARCHIVED },
      });
      expect(result.status).toBe(NeedStatus.ARCHIVED);
    });

    it('should throw BadRequestException if need is still in OPEN status', async () => {
      prisma.need.findUnique.mockResolvedValue({
        status: NeedStatus.OPEN,
      });

      await expect(service.adminArchiveNeed(NEED_ID, ADMIN_USER_ID)).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('adminUnarchiveNeed', () => {
    it('should restore an archived need to its previous status and write audit log', async () => {
      prisma.need.findUnique.mockResolvedValue({
        status: NeedStatus.ARCHIVED,
      });
      prisma.needAuditLog.findFirst.mockResolvedValue({
        action: NeedAdminAction.ARCHIVE,
        meta: { previousStatus: NeedStatus.CANCELLED },
        createdAt: AUDITED_AT,
      });
      prisma.needAuditLog.create.mockResolvedValue({
        createdAt: AUDITED_AT,
      });

      const result = await service.adminUnarchiveNeed(NEED_ID, ADMIN_USER_ID, 'Restoring need');

      expect(prisma.need.update).toHaveBeenCalledWith({
        where: { id: NEED_ID },
        // Restoring a need does not re-close it: closedAt still marks the original close.
        data: { status: NeedStatus.CANCELLED },
      });
      expect(result.status).toBe(NeedStatus.CANCELLED);
      expect(result.action).toBe(NeedAdminAction.UNARCHIVE);
    });

    it('should throw BadRequestException if need is not in ARCHIVED status', async () => {
      prisma.need.findUnique.mockResolvedValue({
        status: NeedStatus.COMPLETED,
      });

      await expect(service.adminUnarchiveNeed(NEED_ID, ADMIN_USER_ID)).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('adminGetNeedAuditLog', () => {
    it('should return mapped audit log entries with pagination meta', async () => {
      prisma.need.findUnique.mockResolvedValue({ id: NEED_ID });
      prisma.needAuditLog.findMany.mockResolvedValue([
        {
          id: 'log-1',
          needId: NEED_ID,
          adminUserId: ADMIN_USER_ID,
          action: NeedAdminAction.CORRECT_CATEGORY,
          meta: { fromCategoryTitle: 'A', toCategoryTitle: 'B' },
          createdAt: AUDITED_AT,
        },
      ]);

      const result = await service.adminGetNeedAuditLog(NEED_ID, 10);

      expect(result.items).toHaveLength(1);
      expect(result.items[0]).toEqual({
        id: 'log-1',
        needId: NEED_ID,
        adminUserId: ADMIN_USER_ID,
        adminName: null,
        adminEmail: null,
        action: NeedAdminAction.CORRECT_CATEGORY,
        meta: { fromCategoryTitle: 'A', toCategoryTitle: 'B' },
        createdAt: AUDITED_AT.toISOString(),
      });
      expect(result.meta.hasNextPage).toBe(false);
      expect(result.meta.nextCursor).toBeNull();
    });

    it('should throw NotFoundException if need does not exist', async () => {
      prisma.need.findUnique.mockResolvedValue(null);

      await expect(service.adminGetNeedAuditLog('nonexistent-id')).rejects.toThrow(
        NotFoundException,
      );
    });
  });
});
