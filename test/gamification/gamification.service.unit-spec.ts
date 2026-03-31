import { getQueueToken } from '@nestjs/bullmq';
import { BadRequestException, InternalServerErrorException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test, TestingModule } from '@nestjs/testing';
import { GamificationEventType, Prisma } from '@prisma/client';

import { LEVEL_UP_EVENT } from '../../src/modules/gamification/gamification.constants';
import { GamificationService } from '../../src/modules/gamification/gamification.service';
import { PrismaService } from '../../src/prisma/prisma.service';

describe('GamificationService', () => {
  let service: GamificationService;
  let prisma: {
    $transaction: jest.Mock;
    $queryRaw: jest.Mock;
    user: { findUnique: jest.Mock };
    gamificationTransaction: { create: jest.Mock; findMany: jest.Mock };
    gamificationPointBalance: { findUnique: jest.Mock; update: jest.Mock };
    gamificationLevelUpEvent: { create: jest.Mock };
    booking: { count: jest.Mock };
    review: { count: jest.Mock };
  };
  let eventEmitter: { emit: jest.Mock };
  let queue: { add: jest.Mock };

  const setupTransaction = () => {
    prisma.$transaction.mockImplementation((cb: (tx: typeof prisma) => Promise<unknown>) =>
      cb(prisma),
    );
  };

  beforeEach(async () => {
    prisma = {
      $transaction: jest.fn(),
      $queryRaw: jest.fn(),
      user: { findUnique: jest.fn() },
      gamificationTransaction: { create: jest.fn(), findMany: jest.fn() },
      gamificationPointBalance: { findUnique: jest.fn(), update: jest.fn() },
      gamificationLevelUpEvent: { create: jest.fn() },
      booking: { count: jest.fn() },
      review: { count: jest.fn() },
    };

    eventEmitter = { emit: jest.fn() };
    queue = { add: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GamificationService,
        { provide: PrismaService, useValue: prisma },
        { provide: EventEmitter2, useValue: eventEmitter },
        { provide: getQueueToken('gamification'), useValue: queue },
      ],
    }).compile();

    service = module.get<GamificationService>(GamificationService);
    setupTransaction();
  });

  const userId = 'user-1';
  const idempotencyKey = 'booking:abc:completed';

  // ── enqueueEvent ──────────────────────────────────────────

  describe('enqueueEvent', () => {
    it('should add job to queue with correct payload and options', async () => {
      await service.enqueueEvent(userId, GamificationEventType.COMPLETED_BOOKING, idempotencyKey, {
        bookingId: 'abc',
      });

      expect(queue.add).toHaveBeenCalledWith(
        'process-gamification-event',
        {
          userId,
          eventType: GamificationEventType.COMPLETED_BOOKING,
          idempotencyKey,
          metadata: { bookingId: 'abc' },
        },
        { attempts: 5, backoff: { type: 'exponential', delay: 1000 } },
      );
    });

    it('should work without metadata', async () => {
      await service.enqueueEvent(userId, GamificationEventType.COMPLETED_BOOKING, idempotencyKey);

      expect(queue.add).toHaveBeenCalledWith(
        'process-gamification-event',
        expect.objectContaining({ metadata: undefined }),
        expect.any(Object),
      );
    });
  });

  // ── processEvent — happy path ─────────────────────────────

  describe('processEvent', () => {
    const setupHappyPath = (totalPoints = 0, currentLevel = 1) => {
      prisma.user.findUnique.mockResolvedValue({ id: userId });
      prisma.$queryRaw
        // INSERT ON CONFLICT
        .mockResolvedValueOnce(undefined)
        // SELECT FOR UPDATE
        .mockResolvedValueOnce([{ id: 'bal-1', totalPoints, currentLevel }]);
      prisma.gamificationTransaction.create.mockResolvedValue({ id: 'tx-1' });
      prisma.gamificationPointBalance.update.mockResolvedValue({});
      prisma.gamificationLevelUpEvent.create.mockResolvedValue({});
    };

    it('should award points and return updated state', async () => {
      setupHappyPath(0, 1);

      const result = await service.processEvent(
        userId,
        GamificationEventType.COMPLETED_BOOKING,
        idempotencyKey,
      );

      expect(result).toEqual({
        totalPoints: 2,
        currentLevel: 1,
        levelUp: false,
      });
    });

    it('should create transaction with correct data', async () => {
      setupHappyPath(0, 1);

      await service.processEvent(userId, GamificationEventType.COMPLETED_BOOKING, idempotencyKey, {
        bookingId: 'abc',
      });

      expect(prisma.gamificationTransaction.create).toHaveBeenCalledWith({
        data: {
          userId,
          eventType: GamificationEventType.COMPLETED_BOOKING,
          points: 2,
          idempotencyKey,
          metadata: { bookingId: 'abc' },
        },
      });
    });

    it('should store DbNull when metadata is undefined', async () => {
      setupHappyPath(0, 1);

      await service.processEvent(userId, GamificationEventType.COMPLETED_BOOKING, idempotencyKey);

      expect(prisma.gamificationTransaction.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ metadata: Prisma.DbNull }),
      });
    });

    it('should update point balance', async () => {
      setupHappyPath(3, 1);

      await service.processEvent(userId, GamificationEventType.COMPLETED_BOOKING, idempotencyKey);

      expect(prisma.gamificationPointBalance.update).toHaveBeenCalledWith({
        where: { userId },
        data: { totalPoints: 5, currentLevel: 2 },
      });
    });

    it('should award 1 point for RATING_AFTER_BOOKING', async () => {
      setupHappyPath(0, 1);

      const result = await service.processEvent(
        userId,
        GamificationEventType.RATING_AFTER_BOOKING,
        'review:abc:created',
      );

      expect(result.totalPoints).toBe(1);
    });

    it('should award 1 point for PROFILE_COMPLETION', async () => {
      setupHappyPath(0, 1);

      const result = await service.processEvent(
        userId,
        GamificationEventType.PROFILE_COMPLETION,
        'profile:abc:completed',
      );

      expect(result.totalPoints).toBe(1);
    });
  });

  // ── processEvent — level up ───────────────────────────────

  describe('processEvent — level up', () => {
    it('should detect level up from 1 to 2 at 5 points', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: userId });
      prisma.$queryRaw
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce([{ id: 'bal-1', totalPoints: 3, currentLevel: 1 }]);
      prisma.gamificationTransaction.create.mockResolvedValue({ id: 'tx-1' });
      prisma.gamificationPointBalance.update.mockResolvedValue({});
      prisma.gamificationLevelUpEvent.create.mockResolvedValue({});

      const result = await service.processEvent(
        userId,
        GamificationEventType.COMPLETED_BOOKING,
        idempotencyKey,
      );

      expect(result).toEqual({ totalPoints: 5, currentLevel: 2, levelUp: true });
    });

    it('should create level-up event record', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: userId });
      prisma.$queryRaw
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce([{ id: 'bal-1', totalPoints: 3, currentLevel: 1 }]);
      prisma.gamificationTransaction.create.mockResolvedValue({ id: 'tx-1' });
      prisma.gamificationPointBalance.update.mockResolvedValue({});
      prisma.gamificationLevelUpEvent.create.mockResolvedValue({});

      await service.processEvent(userId, GamificationEventType.COMPLETED_BOOKING, idempotencyKey);

      expect(prisma.gamificationLevelUpEvent.create).toHaveBeenCalledWith({
        data: {
          userId,
          fromLevel: 1,
          toLevel: 2,
          triggeredByTransactionId: 'tx-1',
        },
      });
    });

    it('should emit LEVEL_UP_EVENT', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: userId });
      prisma.$queryRaw
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce([{ id: 'bal-1', totalPoints: 3, currentLevel: 1 }]);
      prisma.gamificationTransaction.create.mockResolvedValue({ id: 'tx-1' });
      prisma.gamificationPointBalance.update.mockResolvedValue({});
      prisma.gamificationLevelUpEvent.create.mockResolvedValue({});

      await service.processEvent(userId, GamificationEventType.COMPLETED_BOOKING, idempotencyKey);

      expect(eventEmitter.emit).toHaveBeenCalledWith(LEVEL_UP_EVENT, {
        userId,
        currentLevel: 2,
        totalPoints: 5,
      });
    });

    it('should NOT emit event when no level up', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: userId });
      prisma.$queryRaw
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce([{ id: 'bal-1', totalPoints: 0, currentLevel: 1 }]);
      prisma.gamificationTransaction.create.mockResolvedValue({ id: 'tx-1' });
      prisma.gamificationPointBalance.update.mockResolvedValue({});

      await service.processEvent(userId, GamificationEventType.COMPLETED_BOOKING, idempotencyKey);

      expect(eventEmitter.emit).not.toHaveBeenCalled();
    });

    it('should NOT create level-up event record when no level up', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: userId });
      prisma.$queryRaw
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce([{ id: 'bal-1', totalPoints: 0, currentLevel: 1 }]);
      prisma.gamificationTransaction.create.mockResolvedValue({ id: 'tx-1' });
      prisma.gamificationPointBalance.update.mockResolvedValue({});

      await service.processEvent(userId, GamificationEventType.COMPLETED_BOOKING, idempotencyKey);

      expect(prisma.gamificationLevelUpEvent.create).not.toHaveBeenCalled();
    });

    it('should not fail if emit throws', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: userId });
      prisma.$queryRaw
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce([{ id: 'bal-1', totalPoints: 3, currentLevel: 1 }]);
      prisma.gamificationTransaction.create.mockResolvedValue({ id: 'tx-1' });
      prisma.gamificationPointBalance.update.mockResolvedValue({});
      prisma.gamificationLevelUpEvent.create.mockResolvedValue({});
      eventEmitter.emit.mockImplementation(() => {
        throw new Error('emit failed');
      });

      const result = await service.processEvent(
        userId,
        GamificationEventType.COMPLETED_BOOKING,
        idempotencyKey,
      );

      expect(result.levelUp).toBe(true);
    });
  });

  // ── processEvent — error handling ─────────────────────────

  describe('processEvent — error handling', () => {
    it('should throw BadRequestException if user not found', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(
        service.processEvent(userId, GamificationEventType.COMPLETED_BOOKING, idempotencyKey),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw InternalServerErrorException if balance row missing after upsert', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: userId });
      prisma.$queryRaw.mockResolvedValueOnce(undefined).mockResolvedValueOnce([]); // empty — no balance row

      await expect(
        service.processEvent(userId, GamificationEventType.COMPLETED_BOOKING, idempotencyKey),
      ).rejects.toThrow(InternalServerErrorException);
    });

    it('should return current status on duplicate idempotencyKey (P2002)', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: userId });

      const p2002 = new Prisma.PrismaClientKnownRequestError('Unique constraint', {
        code: 'P2002',
        clientVersion: '5.0.0',
        meta: { target: ['idempotencyKey'] },
      });
      prisma.$transaction.mockRejectedValue(p2002);
      prisma.gamificationPointBalance.findUnique.mockResolvedValue({
        totalPoints: 10,
        currentLevel: 3,
      });

      const result = await service.processEvent(
        userId,
        GamificationEventType.COMPLETED_BOOKING,
        idempotencyKey,
      );

      expect(result).toEqual({
        totalPoints: 10,
        currentLevel: 3,
        levelUp: false,
      });
    });

    it('should throw BadRequestException on FK violation (P2003)', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: userId });

      const p2003 = new Prisma.PrismaClientKnownRequestError('Foreign key', {
        code: 'P2003',
        clientVersion: '5.0.0',
        meta: {},
      });
      prisma.$transaction.mockRejectedValue(p2003);

      await expect(
        service.processEvent(userId, GamificationEventType.COMPLETED_BOOKING, idempotencyKey),
      ).rejects.toThrow(BadRequestException);
    });

    it('should rethrow unknown errors', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: userId });
      prisma.$transaction.mockRejectedValue(new Error('DB connection lost'));

      await expect(
        service.processEvent(userId, GamificationEventType.COMPLETED_BOOKING, idempotencyKey),
      ).rejects.toThrow('DB connection lost');
    });
  });

  // ── getUserStatus ─────────────────────────────────────────

  describe('getUserStatus', () => {
    it('should return balance when it exists', async () => {
      prisma.gamificationPointBalance.findUnique.mockResolvedValue({
        totalPoints: 12,
        currentLevel: 3,
      });
      prisma.booking.count.mockResolvedValue(5);
      prisma.review.count.mockResolvedValue(3);

      const result = await service.getUserStatus(userId);

      expect(result).toEqual({
        totalPoints: 12,
        currentLevel: 3,
        nextLevelAt: 20,
        pointsToNextLevel: 8,
        completedBookingsCount: 5,
        reviewsCount: 3,
      });
    });

    it('should return defaults when no balance exists', async () => {
      prisma.gamificationPointBalance.findUnique.mockResolvedValue(null);
      prisma.booking.count.mockResolvedValue(0);
      prisma.review.count.mockResolvedValue(0);

      const result = await service.getUserStatus(userId);

      expect(result).toEqual({
        totalPoints: 0,
        currentLevel: 1,
        nextLevelAt: 5,
        pointsToNextLevel: 5,
        completedBookingsCount: 0,
        reviewsCount: 0,
      });
    });

    it('should return null nextLevelAt at max level', async () => {
      prisma.gamificationPointBalance.findUnique.mockResolvedValue({
        totalPoints: 50,
        currentLevel: 5,
      });
      prisma.booking.count.mockResolvedValue(20);
      prisma.review.count.mockResolvedValue(10);

      const result = await service.getUserStatus(userId);

      expect(result).toEqual({
        totalPoints: 50,
        currentLevel: 5,
        nextLevelAt: null,
        pointsToNextLevel: null,
        completedBookingsCount: 20,
        reviewsCount: 10,
      });
    });
  });

  // ── getPointHistory ───────────────────────────────────────

  describe('getPointHistory', () => {
    const tx = (id: string) => ({
      id,
      userId,
      eventType: GamificationEventType.COMPLETED_BOOKING,
      points: 2,
      createdAt: new Date(),
    });

    it('should return paginated results', async () => {
      const items = Array.from({ length: 21 }, (_, i) => tx(`tx-${i}`));
      prisma.gamificationTransaction.findMany.mockResolvedValue(items);

      const result = await service.getPointHistory(userId, { limit: 20 });

      expect(result.data).toHaveLength(20);
      expect(result.meta.hasNextPage).toBe(true);
      expect(result.meta.nextCursor).toBe('tx-19');
    });

    it('should return hasNextPage=false when no more results', async () => {
      prisma.gamificationTransaction.findMany.mockResolvedValue([tx('tx-1'), tx('tx-2')]);

      const result = await service.getPointHistory(userId, { limit: 20 });

      expect(result.data).toHaveLength(2);
      expect(result.meta.hasNextPage).toBe(false);
      expect(result.meta.nextCursor).toBeNull();
    });

    it('should use default limit of 20', async () => {
      prisma.gamificationTransaction.findMany.mockResolvedValue([]);

      await service.getPointHistory(userId, {});

      expect(prisma.gamificationTransaction.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ take: 21 }),
      );
    });

    it('should pass cursor and skip when cursor provided', async () => {
      prisma.gamificationTransaction.findMany.mockResolvedValue([]);

      await service.getPointHistory(userId, { cursor: 'tx-5' });

      expect(prisma.gamificationTransaction.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          cursor: { id: 'tx-5' },
          skip: 1,
        }),
      );
    });

    it('should filter by eventType when provided', async () => {
      prisma.gamificationTransaction.findMany.mockResolvedValue([]);

      await service.getPointHistory(userId, {
        eventType: GamificationEventType.RATING_AFTER_BOOKING,
      });

      expect(prisma.gamificationTransaction.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId, eventType: GamificationEventType.RATING_AFTER_BOOKING },
        }),
      );
    });
  });
});
