import { Test, TestingModule } from '@nestjs/testing';
import { AnalyticsSource } from '@prisma/client';

import { ReelAnalyticsService } from '../../src/modules/reel-analytics/reel-analytics.service';
import { PrismaService } from '../../src/prisma/prisma.service';

describe('ReelAnalyticsService', () => {
  let service: ReelAnalyticsService;
  let prisma: {
    reelAnalyticsDaily: { findMany: jest.Mock };
    $queryRaw: jest.Mock;
  };

  beforeEach(async () => {
    prisma = {
      reelAnalyticsDaily: { findMany: jest.fn() },
      $queryRaw: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [ReelAnalyticsService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    service = module.get<ReelAnalyticsService>(ReelAnalyticsService);
  });

  const range = { from: '2026-03-01', to: '2026-03-03' };

  // ── getSummary ────────────────────────────────────────────

  describe('getSummary', () => {
    it('should return total and bySource metrics', async () => {
      prisma.reelAnalyticsDaily.findMany.mockResolvedValue([
        {
          date: new Date('2026-03-01'),
          source: AnalyticsSource.SEARCH,
          viewsCount: 100,
          completedViews: 30,
          totalWatchTime: 1000,
        },
        {
          date: new Date('2026-03-02'),
          source: AnalyticsSource.REELS,
          viewsCount: 200,
          completedViews: 80,
          totalWatchTime: 3000,
        },
      ]);

      // countUniqueViewers (total)
      prisma.$queryRaw
        .mockResolvedValueOnce([{ count: BigInt(150) }])
        // countUniqueViewersBySource
        .mockResolvedValueOnce([
          { source: AnalyticsSource.SEARCH, count: BigInt(60) },
          { source: AnalyticsSource.REELS, count: BigInt(90) },
        ]);

      const result = await service.getSummary('reel-1', range);

      expect(result.total).toEqual({
        views: 300,
        uniqueViewers: 150,
        completedViews: 110,
        completionRate: 110 / 300,
        avgWatchTime: 4000 / 300,
      });

      expect(result.bySource[AnalyticsSource.SEARCH]).toEqual({
        views: 100,
        uniqueViewers: 60,
        completedViews: 30,
        completionRate: 30 / 100,
        avgWatchTime: 1000 / 100,
      });

      expect(result.bySource[AnalyticsSource.REELS]).toEqual({
        views: 200,
        uniqueViewers: 90,
        completedViews: 80,
        completionRate: 80 / 200,
        avgWatchTime: 3000 / 200,
      });
    });

    it('should return zero rates when views = 0', async () => {
      prisma.reelAnalyticsDaily.findMany.mockResolvedValue([]);
      prisma.$queryRaw.mockResolvedValueOnce([{ count: BigInt(0) }]).mockResolvedValueOnce([]);

      const result = await service.getSummary('reel-1', range);

      expect(result.total).toEqual({
        views: 0,
        uniqueViewers: 0,
        completedViews: 0,
        completionRate: 0,
        avgWatchTime: 0,
      });
    });

    it('should use COUNT DISTINCT for uniqueViewers, not sum from daily', async () => {
      // Two daily rows with uniqueViewers=50 each, but same users
      // The total uniqueViewers should come from $queryRaw (COUNT DISTINCT), not sum
      prisma.reelAnalyticsDaily.findMany.mockResolvedValue([
        {
          date: new Date('2026-03-01'),
          source: AnalyticsSource.SEARCH,
          viewsCount: 100,
          completedViews: 10,
          totalWatchTime: 500,
        },
        {
          date: new Date('2026-03-02'),
          source: AnalyticsSource.SEARCH,
          viewsCount: 100,
          completedViews: 10,
          totalWatchTime: 500,
        },
      ]);

      prisma.$queryRaw
        .mockResolvedValueOnce([{ count: BigInt(75) }]) // not 50+50=100
        .mockResolvedValueOnce([{ source: AnalyticsSource.SEARCH, count: BigInt(75) }]);

      const result = await service.getSummary('reel-1', range);

      expect(result.total.uniqueViewers).toBe(75);
    });
  });

  // ── getTimeseries ─────────────────────────────────────────

  describe('getTimeseries', () => {
    it('should fill missing dates with zeros', async () => {
      prisma.reelAnalyticsDaily.findMany.mockResolvedValue([
        {
          date: new Date('2026-03-01'),
          source: AnalyticsSource.SEARCH,
          viewsCount: 50,
          completedViews: 10,
          totalWatchTime: 200,
        },
      ]);

      prisma.$queryRaw.mockResolvedValueOnce([{ date: new Date('2026-03-01'), count: BigInt(30) }]);

      const result = await service.getTimeseries('reel-1', range);

      expect(result).toHaveLength(3); // Mar 1, 2, 3

      // Day with data
      expect(result[0]).toEqual({
        date: '2026-03-01',
        views: 50,
        uniqueViewers: 30,
        completedViews: 10,
        completionRate: 10 / 50,
        avgWatchTime: 200 / 50,
      });

      // Missing days filled with zeros
      expect(result[1]).toEqual({
        date: '2026-03-02',
        views: 0,
        uniqueViewers: 0,
        completedViews: 0,
        completionRate: 0,
        avgWatchTime: 0,
      });

      expect(result[2]).toEqual({
        date: '2026-03-03',
        views: 0,
        uniqueViewers: 0,
        completedViews: 0,
        completionRate: 0,
        avgWatchTime: 0,
      });
    });

    it('should aggregate multiple sources into same date', async () => {
      prisma.reelAnalyticsDaily.findMany.mockResolvedValue([
        {
          date: new Date('2026-03-01'),
          source: AnalyticsSource.SEARCH,
          viewsCount: 50,
          completedViews: 10,
          totalWatchTime: 200,
        },
        {
          date: new Date('2026-03-01'),
          source: AnalyticsSource.REELS,
          viewsCount: 100,
          completedViews: 40,
          totalWatchTime: 600,
        },
      ]);

      prisma.$queryRaw.mockResolvedValueOnce([
        { date: new Date('2026-03-01'), count: BigInt(120) },
      ]);

      const result = await service.getTimeseries('reel-1', range);

      expect(result[0]).toEqual({
        date: '2026-03-01',
        views: 150,
        uniqueViewers: 120,
        completedViews: 50,
        completionRate: 50 / 150,
        avgWatchTime: 800 / 150,
      });
    });

    it('should return all days in range inclusively', async () => {
      prisma.reelAnalyticsDaily.findMany.mockResolvedValue([]);
      prisma.$queryRaw.mockResolvedValueOnce([]);

      const result = await service.getTimeseries('reel-1', {
        from: '2026-03-10',
        to: '2026-03-15',
      });

      expect(result).toHaveLength(6);
      expect(result[0].date).toBe('2026-03-10');
      expect(result[5].date).toBe('2026-03-15');
    });
  });

  // ── getSources ────────────────────────────────────────────

  describe('getSources', () => {
    it('should always return all 3 sources even with no data', async () => {
      prisma.reelAnalyticsDaily.findMany.mockResolvedValue([]);
      prisma.$queryRaw.mockResolvedValueOnce([]);

      const result = await service.getSources('reel-1', range);

      expect(result).toHaveLength(3);
      expect(result.map((r) => r.source)).toEqual([
        AnalyticsSource.SEARCH,
        AnalyticsSource.CATEGORIES,
        AnalyticsSource.REELS,
      ]);

      for (const entry of result) {
        expect(entry.views).toBe(0);
        expect(entry.uniqueViewers).toBe(0);
        expect(entry.completedViews).toBe(0);
        expect(entry.completionRate).toBe(0);
        expect(entry.avgWatchTime).toBe(0);
      }
    });

    it('should return correct metrics per source', async () => {
      prisma.reelAnalyticsDaily.findMany.mockResolvedValue([
        {
          date: new Date('2026-03-01'),
          source: AnalyticsSource.CATEGORIES,
          viewsCount: 300,
          completedViews: 90,
          totalWatchTime: 2400,
        },
      ]);

      prisma.$queryRaw.mockResolvedValueOnce([
        { source: AnalyticsSource.CATEGORIES, count: BigInt(200) },
      ]);

      const result = await service.getSources('reel-1', range);

      const categories = result.find((r) => r.source === AnalyticsSource.CATEGORIES)!;
      expect(categories).toEqual({
        source: AnalyticsSource.CATEGORIES,
        views: 300,
        uniqueViewers: 200,
        completedViews: 90,
        completionRate: 90 / 300,
        avgWatchTime: 2400 / 300,
      });

      // Other sources should be zero
      const search = result.find((r) => r.source === AnalyticsSource.SEARCH)!;
      expect(search.views).toBe(0);
    });
  });
});
