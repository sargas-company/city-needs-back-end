import { Test, TestingModule } from '@nestjs/testing';
import { AnalyticsSource } from '@prisma/client';

import { ReelAnalyticsAggregationService } from '../../src/modules/reel-analytics/reel-analytics-aggregation.service';
import { PrismaService } from '../../src/prisma/prisma.service';

describe('ReelAnalyticsAggregationService', () => {
  let service: ReelAnalyticsAggregationService;
  let prisma: {
    analyticsCursor: { findUnique: jest.Mock; upsert: jest.Mock };
    reelAnalyticsDaily: { upsert: jest.Mock };
    $queryRaw: jest.Mock;
    $executeRaw: jest.Mock;
  };

  beforeEach(async () => {
    prisma = {
      analyticsCursor: {
        findUnique: jest.fn(),
        upsert: jest.fn(),
      },
      reelAnalyticsDaily: {
        upsert: jest.fn(),
      },
      $queryRaw: jest.fn(),
      $executeRaw: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [ReelAnalyticsAggregationService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    service = module.get<ReelAnalyticsAggregationService>(ReelAnalyticsAggregationService);
  });

  // ── No events ─────────────────────────────────────────────

  it('should do nothing when there are no events', async () => {
    prisma.analyticsCursor.findUnique.mockResolvedValue(null);
    prisma.$queryRaw.mockResolvedValue([]);

    await service.aggregate();

    expect(prisma.analyticsCursor.upsert).not.toHaveBeenCalled();
    expect(prisma.reelAnalyticsDaily.upsert).not.toHaveBeenCalled();
  });

  // ── Default cursor ────────────────────────────────────────

  it('should use epoch as default cursor on first run', async () => {
    prisma.analyticsCursor.findUnique.mockResolvedValue(null);
    prisma.$queryRaw.mockResolvedValue([]);

    await service.aggregate();

    // fetchEvents called with epoch cursor
    expect(prisma.$queryRaw).toHaveBeenCalled();
  });

  it('should use stored cursor when available', async () => {
    const storedDate = new Date('2026-03-17T12:00:00Z');
    prisma.analyticsCursor.findUnique.mockResolvedValue({
      key: 'reel_views',
      lastProcessedAt: storedDate,
    });
    prisma.$queryRaw.mockResolvedValue([]);

    await service.aggregate();

    expect(prisma.analyticsCursor.findUnique).toHaveBeenCalledWith({
      where: { key: 'reel_views' },
    });
  });

  // ── Cursor stuck protection ───────────────────────────────

  it('should break if cursor does not advance (infinite loop protection)', async () => {
    const cursor = new Date('2026-03-17T10:00:00Z');
    prisma.analyticsCursor.findUnique.mockResolvedValue({
      key: 'reel_views',
      lastProcessedAt: cursor,
    });

    // All events have the same createdAt as cursor — cursor won't advance
    prisma.$queryRaw.mockResolvedValue([
      {
        reelId: 'reel-1',
        date: new Date('2026-03-17'),
        source: AnalyticsSource.REELS,
        watchTimeSec: 10,
        completed: false,
        createdAt: cursor, // same as cursor — no advancement
      },
    ]);

    await service.aggregate();

    // Should NOT upsert because it broke out of the loop
    expect(prisma.reelAnalyticsDaily.upsert).not.toHaveBeenCalled();
    expect(prisma.analyticsCursor.upsert).not.toHaveBeenCalled();
  });

  // ── Single batch processing ───────────────────────────────

  it('should process a single batch of events correctly', async () => {
    const cursor = new Date('2026-03-17T00:00:00Z');
    const eventTime = new Date('2026-03-17T01:00:00Z');

    prisma.analyticsCursor.findUnique.mockResolvedValue({
      key: 'reel_views',
      lastProcessedAt: cursor,
    });

    // First call: fetchEvents returns events
    // Second call: fetchUniqueViewerCounts
    // Third call: fetchEvents returns empty (loop exit)
    prisma.$queryRaw
      .mockResolvedValueOnce([
        {
          reelId: 'reel-1',
          date: new Date('2026-03-17'),
          source: AnalyticsSource.SEARCH,
          watchTimeSec: 15,
          completed: true,
          createdAt: eventTime,
        },
        {
          reelId: 'reel-1',
          date: new Date('2026-03-17'),
          source: AnalyticsSource.SEARCH,
          watchTimeSec: 8,
          completed: false,
          createdAt: eventTime,
        },
        {
          reelId: 'reel-1',
          date: new Date('2026-03-17'),
          source: null, // should fallback to REELS
          watchTimeSec: 20,
          completed: true,
          createdAt: eventTime,
        },
      ])
      .mockResolvedValueOnce([
        // fetchUniqueViewerCounts result
        {
          reelId: 'reel-1',
          date: new Date('2026-03-17'),
          source: AnalyticsSource.SEARCH,
          count: BigInt(5),
        },
        {
          reelId: 'reel-1',
          date: new Date('2026-03-17'),
          source: AnalyticsSource.REELS,
          count: BigInt(3),
        },
      ]);

    prisma.$executeRaw.mockResolvedValue(0);

    await service.aggregate();

    // insertUniqueViewers was called
    expect(prisma.$executeRaw).toHaveBeenCalled();

    // Two groups: SEARCH (2 events) and REELS (1 event from null fallback)
    expect(prisma.reelAnalyticsDaily.upsert).toHaveBeenCalledTimes(2);

    // Verify SEARCH group upsert
    expect(prisma.reelAnalyticsDaily.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          reelId_date_source: {
            reelId: 'reel-1',
            date: expect.any(Date),
            source: AnalyticsSource.SEARCH,
          },
        },
        create: expect.objectContaining({
          viewsCount: 2,
          completedViews: 1,
          totalWatchTime: 23,
          uniqueViewers: 5,
        }),
        update: expect.objectContaining({
          viewsCount: { increment: 2 },
          completedViews: { increment: 1 },
          totalWatchTime: { increment: 23 },
          uniqueViewers: 5, // replaced, not incremented
        }),
      }),
    );

    // Verify REELS group upsert (null source fallback)
    expect(prisma.reelAnalyticsDaily.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          reelId_date_source: {
            reelId: 'reel-1',
            date: expect.any(Date),
            source: AnalyticsSource.REELS,
          },
        },
        create: expect.objectContaining({
          viewsCount: 1,
          completedViews: 1,
          totalWatchTime: 20,
          uniqueViewers: 3,
        }),
      }),
    );

    // Cursor updated
    expect(prisma.analyticsCursor.upsert).toHaveBeenCalledWith({
      where: { key: 'reel_views' },
      update: { lastProcessedAt: eventTime },
      create: { key: 'reel_views', lastProcessedAt: eventTime },
    });
  });

  // ── Source null fallback ───────────────────────────────────

  it('should group events with null source under REELS', async () => {
    const cursor = new Date('2026-03-17T00:00:00Z');
    const eventTime = new Date('2026-03-17T01:00:00Z');

    prisma.analyticsCursor.findUnique.mockResolvedValue({
      key: 'reel_views',
      lastProcessedAt: cursor,
    });

    prisma.$queryRaw
      .mockResolvedValueOnce([
        {
          reelId: 'reel-1',
          date: new Date('2026-03-17'),
          source: null,
          watchTimeSec: 10,
          completed: false,
          createdAt: eventTime,
        },
      ])
      .mockResolvedValueOnce([]); // unique viewer counts

    prisma.$executeRaw.mockResolvedValue(0);

    await service.aggregate();

    expect(prisma.reelAnalyticsDaily.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          reelId_date_source: expect.objectContaining({
            source: AnalyticsSource.REELS,
          }),
        },
      }),
    );
  });

  // ── Upsert logic ──────────────────────────────────────────

  it('should increment viewsCount/completedViews/totalWatchTime on update', async () => {
    const cursor = new Date('2026-03-17T00:00:00Z');
    const eventTime = new Date('2026-03-17T01:00:00Z');

    prisma.analyticsCursor.findUnique.mockResolvedValue({
      key: 'reel_views',
      lastProcessedAt: cursor,
    });

    prisma.$queryRaw
      .mockResolvedValueOnce([
        {
          reelId: 'reel-1',
          date: new Date('2026-03-17'),
          source: AnalyticsSource.REELS,
          watchTimeSec: 10,
          completed: true,
          createdAt: eventTime,
        },
      ])
      .mockResolvedValueOnce([]); // unique viewer counts

    prisma.$executeRaw.mockResolvedValue(0);

    await service.aggregate();

    expect(prisma.reelAnalyticsDaily.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          viewsCount: { increment: 1 },
          completedViews: { increment: 1 },
          totalWatchTime: { increment: 10 },
        }),
      }),
    );
  });

  it('should replace uniqueViewers (not increment) on update', async () => {
    const cursor = new Date('2026-03-17T00:00:00Z');
    const eventTime = new Date('2026-03-17T01:00:00Z');

    prisma.analyticsCursor.findUnique.mockResolvedValue({
      key: 'reel_views',
      lastProcessedAt: cursor,
    });

    prisma.$queryRaw
      .mockResolvedValueOnce([
        {
          reelId: 'reel-1',
          date: new Date('2026-03-17'),
          source: AnalyticsSource.REELS,
          watchTimeSec: 10,
          completed: false,
          createdAt: eventTime,
        },
      ])
      .mockResolvedValueOnce([
        {
          reelId: 'reel-1',
          date: new Date('2026-03-17'),
          source: AnalyticsSource.REELS,
          count: BigInt(42),
        },
      ]);

    prisma.$executeRaw.mockResolvedValue(0);

    await service.aggregate();

    expect(prisma.reelAnalyticsDaily.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          uniqueViewers: 42, // plain number, not { increment: 42 }
        }),
      }),
    );
  });

  // ── Batch break on < BATCH_SIZE ───────────────────────────

  it('should break loop when batch returns fewer than 5000 events', async () => {
    const cursor = new Date('2026-03-17T00:00:00Z');
    const eventTime = new Date('2026-03-17T01:00:00Z');

    prisma.analyticsCursor.findUnique.mockResolvedValue({
      key: 'reel_views',
      lastProcessedAt: cursor,
    });

    // Only 2 events (< 5000) — should process and exit
    prisma.$queryRaw
      .mockResolvedValueOnce([
        {
          reelId: 'reel-1',
          date: new Date('2026-03-17'),
          source: AnalyticsSource.REELS,
          watchTimeSec: 10,
          completed: false,
          createdAt: eventTime,
        },
        {
          reelId: 'reel-1',
          date: new Date('2026-03-17'),
          source: AnalyticsSource.REELS,
          watchTimeSec: 5,
          completed: false,
          createdAt: eventTime,
        },
      ])
      .mockResolvedValueOnce([]); // unique viewer counts

    prisma.$executeRaw.mockResolvedValue(0);

    await service.aggregate();

    // Should only query events once (no second loop iteration)
    // $queryRaw called twice: fetchEvents + fetchUniqueViewerCounts
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
  });
});
