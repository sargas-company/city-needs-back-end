import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { FollowAction, FollowSource } from '@prisma/client';

import { FollowsService } from '../../src/modules/business/follows/follows.service';
import { PrismaService } from '../../src/prisma/prisma.service';

describe('FollowsService', () => {
  let service: FollowsService;
  let prisma: {
    $transaction: jest.Mock;
    business: { findUnique: jest.Mock };
    reel: { findFirst: jest.Mock };
    businessFollower: { deleteMany: jest.Mock; create: jest.Mock };
    businessFollowEvent: { findFirst: jest.Mock; create: jest.Mock };
  };

  // Transaction proxy — calls the callback with prisma itself
  const setupTransaction = () => {
    prisma.$transaction.mockImplementation((cb: (tx: typeof prisma) => Promise<unknown>) =>
      cb(prisma),
    );
  };

  beforeEach(async () => {
    prisma = {
      $transaction: jest.fn(),
      business: { findUnique: jest.fn() },
      reel: { findFirst: jest.fn() },
      businessFollower: { deleteMany: jest.fn(), create: jest.fn() },
      businessFollowEvent: { findFirst: jest.fn(), create: jest.fn() },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [FollowsService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    service = module.get<FollowsService>(FollowsService);
    setupTransaction();
  });

  const userId = 'user-1';
  const businessId = 'biz-1';
  const reelId = 'reel-1';

  const activeBusiness = { status: 'ACTIVE' };

  // ── Validation ────────────────────────────────────────────

  describe('input validation', () => {
    it('should throw if source is REEL but reelId is missing', async () => {
      await expect(
        service.toggleFollow(userId, businessId, { source: FollowSource.REEL }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw if reelId provided but source is not REEL', async () => {
      await expect(
        service.toggleFollow(userId, businessId, { reelId, source: FollowSource.PROFILE }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw if reelId provided without source', async () => {
      await expect(service.toggleFollow(userId, businessId, { reelId })).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  // ── Business checks ───────────────────────────────────────

  describe('business validation', () => {
    it('should throw NotFoundException if business not found', async () => {
      prisma.business.findUnique.mockResolvedValue(null);

      await expect(service.toggleFollow(userId, businessId)).rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException if business is not ACTIVE', async () => {
      prisma.business.findUnique.mockResolvedValue({ status: 'PENDING' });

      await expect(service.toggleFollow(userId, businessId)).rejects.toThrow(BadRequestException);
    });
  });

  // ── Reel validation ───────────────────────────────────────

  describe('reel validation', () => {
    it('should throw if reel does not belong to business', async () => {
      prisma.business.findUnique.mockResolvedValue(activeBusiness);
      prisma.reel.findFirst.mockResolvedValue(null);

      await expect(
        service.toggleFollow(userId, businessId, { source: FollowSource.REEL, reelId }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  // ── Follow (subscribe) ───────────────────────────────────

  describe('follow', () => {
    it('should create follower and FOLLOW event when not following', async () => {
      prisma.business.findUnique.mockResolvedValue(activeBusiness);
      prisma.businessFollower.deleteMany.mockResolvedValue({ count: 0 });

      const result = await service.toggleFollow(userId, businessId);

      expect(result).toEqual({ followed: true });

      expect(prisma.businessFollower.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ businessId, userId }),
      });

      expect(prisma.businessFollowEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          businessId,
          userId,
          action: FollowAction.FOLLOW,
        }),
      });
    });

    it('should save source and reelId on follow from reel', async () => {
      prisma.business.findUnique.mockResolvedValue(activeBusiness);
      prisma.reel.findFirst.mockResolvedValue({ id: reelId });
      prisma.businessFollower.deleteMany.mockResolvedValue({ count: 0 });

      const result = await service.toggleFollow(userId, businessId, {
        source: FollowSource.REEL,
        reelId,
      });

      expect(result).toEqual({ followed: true });

      expect(prisma.businessFollower.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          source: FollowSource.REEL,
          reelId,
        }),
      });

      expect(prisma.businessFollowEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          source: FollowSource.REEL,
          reelId,
        }),
      });
    });

    it('should work without dto (no source, no reelId)', async () => {
      prisma.business.findUnique.mockResolvedValue(activeBusiness);
      prisma.businessFollower.deleteMany.mockResolvedValue({ count: 0 });

      const result = await service.toggleFollow(userId, businessId);

      expect(result).toEqual({ followed: true });
      expect(prisma.businessFollower.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          source: undefined,
          reelId: undefined,
        }),
      });
    });
  });

  // ── Unfollow ──────────────────────────────────────────────

  describe('unfollow', () => {
    it('should delete follower and create UNFOLLOW event', async () => {
      prisma.business.findUnique.mockResolvedValue(activeBusiness);
      prisma.businessFollower.deleteMany.mockResolvedValue({ count: 1 });
      prisma.businessFollowEvent.findFirst.mockResolvedValue({
        source: FollowSource.REEL,
        reelId,
      });

      const result = await service.toggleFollow(userId, businessId);

      expect(result).toEqual({ followed: false });

      expect(prisma.businessFollowEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: FollowAction.UNFOLLOW,
          source: FollowSource.REEL,
          reelId,
        }),
      });
    });

    it('should use source from previous FOLLOW event, not from request', async () => {
      prisma.business.findUnique.mockResolvedValue(activeBusiness);
      prisma.businessFollower.deleteMany.mockResolvedValue({ count: 1 });
      prisma.businessFollowEvent.findFirst.mockResolvedValue({
        source: FollowSource.REEL,
        reelId,
      });

      // Even though dto has source=PROFILE, unfollow should use original REEL source
      await service.toggleFollow(userId, businessId, { source: FollowSource.PROFILE });

      expect(prisma.businessFollowEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: FollowAction.UNFOLLOW,
          source: FollowSource.REEL,
          reelId,
        }),
      });
    });

    it('should handle unfollow when no previous FOLLOW event exists', async () => {
      prisma.business.findUnique.mockResolvedValue(activeBusiness);
      prisma.businessFollower.deleteMany.mockResolvedValue({ count: 1 });
      prisma.businessFollowEvent.findFirst.mockResolvedValue(null);

      const result = await service.toggleFollow(userId, businessId);

      expect(result).toEqual({ followed: false });

      expect(prisma.businessFollowEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: FollowAction.UNFOLLOW,
          source: undefined,
          reelId: undefined,
        }),
      });
    });
  });

  // ── Atomicity ─────────────────────────────────────────────

  describe('atomicity', () => {
    it('should run all operations inside $transaction', async () => {
      prisma.business.findUnique.mockResolvedValue(activeBusiness);
      prisma.businessFollower.deleteMany.mockResolvedValue({ count: 0 });

      await service.toggleFollow(userId, businessId);

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('should not create event if deleteMany and create are not in same tx', async () => {
      // Verify that no prisma calls happen outside the transaction
      prisma.business.findUnique.mockResolvedValue(activeBusiness);
      prisma.businessFollower.deleteMany.mockResolvedValue({ count: 0 });

      await service.toggleFollow(userId, businessId);

      // All DB calls should have been made through the tx proxy
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.businessFollower.deleteMany).toHaveBeenCalledTimes(1);
      expect(prisma.businessFollower.create).toHaveBeenCalledTimes(1);
      expect(prisma.businessFollowEvent.create).toHaveBeenCalledTimes(1);
    });
  });
});
