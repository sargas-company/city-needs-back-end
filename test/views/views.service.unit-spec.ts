import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { AnalyticsSource, User } from '@prisma/client';

import { ViewsService } from '../../src/modules/reels/views/views.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { RedisService } from '../../src/redis/redis.service';

describe('ViewsService', () => {
  let service: ViewsService;
  let prisma: {
    reel: { findUnique: jest.Mock };
    reelViewEvent: { create: jest.Mock };
  };
  let redis: { setNx: jest.Mock };

  const mockUser = { id: 'user-1' } as User;
  const OTHER_BUSINESS = { ownerUserId: 'owner-9' };

  beforeEach(async () => {
    prisma = {
      reel: { findUnique: jest.fn() },
      reelViewEvent: { create: jest.fn() },
    };

    redis = { setNx: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ViewsService,
        { provide: PrismaService, useValue: prisma },
        { provide: RedisService, useValue: redis },
      ],
    }).compile();

    service = module.get<ViewsService>(ViewsService);
  });

  // ── Input validation ──────────────────────────────────────

  it('should return early if watchTimeSec is not a number', async () => {
    await service.trackView(mockUser, 'reel-1', {
      watchTimeSec: 'abc' as unknown as number,
    });

    expect(prisma.reel.findUnique).not.toHaveBeenCalled();
  });

  it('should return early if watchTimeSec <= 0', async () => {
    await service.trackView(mockUser, 'reel-1', { watchTimeSec: 0 });

    expect(prisma.reel.findUnique).not.toHaveBeenCalled();
  });

  it('should return early if watchTimeSec is negative', async () => {
    await service.trackView(mockUser, 'reel-1', { watchTimeSec: -5 });

    expect(prisma.reel.findUnique).not.toHaveBeenCalled();
  });

  // ── Reel lookup ───────────────────────────────────────────

  it('should throw NotFoundException if reel does not exist', async () => {
    prisma.reel.findUnique.mockResolvedValue(null);

    await expect(service.trackView(mockUser, 'reel-1', { watchTimeSec: 10 })).rejects.toThrow(
      NotFoundException,
    );
  });

  // An owner watching their own reel must not show up in its analytics; the call still succeeds.
  it('should not record a view of the viewer’s own reel', async () => {
    prisma.reel.findUnique.mockResolvedValue({
      id: 'reel-1',
      durationSeconds: 10,
      business: { ownerUserId: mockUser.id },
    });

    await expect(
      service.trackView(mockUser, 'reel-1', { watchTimeSec: 10 }),
    ).resolves.toBeUndefined();

    expect(redis.setNx).not.toHaveBeenCalled();
    expect(prisma.reelViewEvent.create).not.toHaveBeenCalled();
  });

  // ── Watch time clamping ───────────────────────────────────

  it('should clamp watchTimeSec to durationSeconds + 2', async () => {
    prisma.reel.findUnique.mockResolvedValue({
      id: 'reel-1',
      durationSeconds: 10,
      business: OTHER_BUSINESS,
    });
    redis.setNx.mockResolvedValue(true);

    await service.trackView(mockUser, 'reel-1', { watchTimeSec: 50 });

    expect(prisma.reelViewEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ watchTimeSec: 12 }),
      }),
    );
  });

  it('should not clamp if watchTimeSec <= durationSeconds + 2', async () => {
    prisma.reel.findUnique.mockResolvedValue({
      id: 'reel-1',
      durationSeconds: 30,
      business: OTHER_BUSINESS,
    });
    redis.setNx.mockResolvedValue(true);

    await service.trackView(mockUser, 'reel-1', { watchTimeSec: 15 });

    expect(prisma.reelViewEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ watchTimeSec: 15 }),
      }),
    );
  });

  it('should not clamp if durationSeconds is null', async () => {
    prisma.reel.findUnique.mockResolvedValue({
      id: 'reel-1',
      durationSeconds: null,
      business: OTHER_BUSINESS,
    });
    redis.setNx.mockResolvedValue(true);

    await service.trackView(mockUser, 'reel-1', { watchTimeSec: 100 });

    expect(prisma.reelViewEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ watchTimeSec: 100 }),
      }),
    );
  });

  // ── Minimum watch time filter ─────────────────────────────

  it('should return early if watchTimeSec < 3 (after clamping)', async () => {
    prisma.reel.findUnique.mockResolvedValue({
      id: 'reel-1',
      durationSeconds: 1,
      business: OTHER_BUSINESS,
    });

    // duration=1, max=3, watchTimeSec=2 -> clamped to 2 -> < 3 -> skip
    await service.trackView(mockUser, 'reel-1', { watchTimeSec: 2 });

    expect(redis.setNx).not.toHaveBeenCalled();
    expect(prisma.reelViewEvent.create).not.toHaveBeenCalled();
  });

  it('should skip views with watchTimeSec exactly 2', async () => {
    prisma.reel.findUnique.mockResolvedValue({
      id: 'reel-1',
      durationSeconds: 30,
      business: OTHER_BUSINESS,
    });

    await service.trackView(mockUser, 'reel-1', { watchTimeSec: 2 });

    expect(prisma.reelViewEvent.create).not.toHaveBeenCalled();
  });

  // ── Redis deduplication ───────────────────────────────────

  it('should skip if Redis dedup key already exists', async () => {
    prisma.reel.findUnique.mockResolvedValue({
      id: 'reel-1',
      durationSeconds: 30,
      business: OTHER_BUSINESS,
    });
    redis.setNx.mockResolvedValue(false);

    await service.trackView(mockUser, 'reel-1', { watchTimeSec: 10 });

    expect(redis.setNx).toHaveBeenCalledWith('reel:view:v1:user-1:reel-1', '1', 10);
    expect(prisma.reelViewEvent.create).not.toHaveBeenCalled();
  });

  it('should use correct Redis key format', async () => {
    prisma.reel.findUnique.mockResolvedValue({
      id: 'reel-1',
      durationSeconds: 30,
      business: OTHER_BUSINESS,
    });
    redis.setNx.mockResolvedValue(true);

    await service.trackView(mockUser, 'reel-1', { watchTimeSec: 10 });

    expect(redis.setNx).toHaveBeenCalledWith('reel:view:v1:user-1:reel-1', '1', 10);
  });

  // ── Completion calculation ────────────────────────────────

  it('should set completed=true when watchTime >= 90% of duration', async () => {
    prisma.reel.findUnique.mockResolvedValue({
      id: 'reel-1',
      durationSeconds: 10,
      business: OTHER_BUSINESS,
    });
    redis.setNx.mockResolvedValue(true);

    await service.trackView(mockUser, 'reel-1', { watchTimeSec: 9 });

    expect(prisma.reelViewEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ completed: true }),
      }),
    );
  });

  it('should set completed=false when watchTime < 90% of duration', async () => {
    prisma.reel.findUnique.mockResolvedValue({
      id: 'reel-1',
      durationSeconds: 10,
      business: OTHER_BUSINESS,
    });
    redis.setNx.mockResolvedValue(true);

    await service.trackView(mockUser, 'reel-1', { watchTimeSec: 8 });

    expect(prisma.reelViewEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ completed: false }),
      }),
    );
  });

  it('should set completed=false when durationSeconds is null', async () => {
    prisma.reel.findUnique.mockResolvedValue({
      id: 'reel-1',
      durationSeconds: null,
      business: OTHER_BUSINESS,
    });
    redis.setNx.mockResolvedValue(true);

    await service.trackView(mockUser, 'reel-1', { watchTimeSec: 10 });

    expect(prisma.reelViewEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ completed: false }),
      }),
    );
  });

  // ── Successful event creation ─────────────────────────────

  it('should create ReelViewEvent with all correct fields', async () => {
    prisma.reel.findUnique.mockResolvedValue({
      id: 'reel-1',
      durationSeconds: 30,
      business: OTHER_BUSINESS,
    });
    redis.setNx.mockResolvedValue(true);

    await service.trackView(mockUser, 'reel-1', {
      watchTimeSec: 15,
      sessionId: 'session-abc',
      source: AnalyticsSource.SEARCH,
    });

    expect(prisma.reelViewEvent.create).toHaveBeenCalledWith({
      data: {
        reelId: 'reel-1',
        viewerUserId: 'user-1',
        sessionId: 'session-abc',
        watchTimeSec: 15,
        completed: false,
        source: AnalyticsSource.SEARCH,
      },
    });
  });

  it('should save source as null when not provided', async () => {
    prisma.reel.findUnique.mockResolvedValue({
      id: 'reel-1',
      durationSeconds: 30,
      business: OTHER_BUSINESS,
    });
    redis.setNx.mockResolvedValue(true);

    await service.trackView(mockUser, 'reel-1', { watchTimeSec: 10 });

    expect(prisma.reelViewEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ source: null, sessionId: null }),
      }),
    );
  });
});
