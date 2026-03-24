import { Injectable } from '@nestjs/common';
import { AnalyticsSource } from '@prisma/client';
import { PrismaService } from 'src/prisma/prisma.service';

import { AnalyticsRangeDto } from './dto/analytics-range.dto';

export interface MetricsBlock {
  views: number;
  uniqueViewers: number;
  completedViews: number;
  completionRate: number;
  avgWatchTime: number;
}

const ANALYTICS_SOURCES: AnalyticsSource[] = [
  AnalyticsSource.SEARCH,
  AnalyticsSource.CATEGORIES,
  AnalyticsSource.REELS,
];

const DAILY_SELECT = {
  date: true,
  source: true,
  viewsCount: true,
  completedViews: true,
  totalWatchTime: true,
} as const;

type DailyRow = {
  date: Date;
  source: AnalyticsSource;
  viewsCount: number;
  completedViews: number;
  totalWatchTime: number;
};

const DAY_MS = 86_400_000;

@Injectable()
export class ReelAnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  async getSummary(reelId: string, range: AnalyticsRangeDto) {
    const { from, to } = this.normalizeRange(range);

    const [rows, totalUniqueViewers, uniqueBySource, followersFromReel] = await Promise.all([
      this.fetchDaily(reelId, from, to),
      this.countUniqueViewers(reelId, from, to),
      this.countUniqueViewersBySource(reelId, from, to),
      this.countFollowersFromReel(reelId, from, to),
    ]);

    const total = this.aggregateMetrics(rows, totalUniqueViewers);

    const sourceMap = this.groupBySource(rows);
    const bySource: Partial<Record<AnalyticsSource, MetricsBlock>> = {};

    for (const [source, sourceRows] of sourceMap) {
      bySource[source] = this.aggregateMetrics(sourceRows, uniqueBySource.get(source) ?? 0);
    }

    return { total: { ...total, followersFromReel }, bySource };
  }

  async getTimeseries(reelId: string, range: AnalyticsRangeDto) {
    const { from, to } = this.normalizeRange(range);

    const [rows, uniqueByDate] = await Promise.all([
      this.fetchDaily(reelId, from, to),
      this.countUniqueViewersByDate(reelId, from, to),
    ]);

    const dateMap = new Map<
      string,
      { views: number; completedViews: number; totalWatchTime: number }
    >();

    for (const row of rows) {
      const dateStr = row.date.toISOString().slice(0, 10);
      let entry = dateMap.get(dateStr);
      if (!entry) {
        entry = { views: 0, completedViews: 0, totalWatchTime: 0 };
        dateMap.set(dateStr, entry);
      }
      entry.views += row.viewsCount;
      entry.completedViews += row.completedViews;
      entry.totalWatchTime += row.totalWatchTime;
    }

    const dates = this.buildDateRange(from, to);
    const result: Array<{ date: string } & MetricsBlock> = [];

    for (const dateStr of dates) {
      const entry = dateMap.get(dateStr);
      const uniqueViewers = uniqueByDate.get(dateStr) ?? 0;

      if (entry) {
        result.push({
          date: dateStr,
          views: entry.views,
          uniqueViewers,
          completedViews: entry.completedViews,
          completionRate: entry.views > 0 ? entry.completedViews / entry.views : 0,
          avgWatchTime: entry.views > 0 ? entry.totalWatchTime / entry.views : 0,
        });
      } else {
        result.push({
          date: dateStr,
          views: 0,
          uniqueViewers: 0,
          completedViews: 0,
          completionRate: 0,
          avgWatchTime: 0,
        });
      }
    }

    return result;
  }

  async getSources(reelId: string, range: AnalyticsRangeDto) {
    const { from, to } = this.normalizeRange(range);

    const [rows, uniqueBySource] = await Promise.all([
      this.fetchDaily(reelId, from, to),
      this.countUniqueViewersBySource(reelId, from, to),
    ]);

    const sourceMap = this.groupBySource(rows);
    const result: Array<{ source: AnalyticsSource } & MetricsBlock> = [];

    for (const source of ANALYTICS_SOURCES) {
      const sourceRows = sourceMap.get(source) ?? [];
      const uniqueViewers = uniqueBySource.get(source) ?? 0;
      result.push({ source, ...this.aggregateMetrics(sourceRows, uniqueViewers) });
    }

    return result;
  }

  async getFollowerGrowth(reelId: string, range: AnalyticsRangeDto) {
    const { from, to } = this.normalizeRange(range);

    const rows = await this.prisma.$queryRaw<Array<{ date: Date; count: bigint }>>`
      SELECT "createdAt"::date as "date", COUNT(*) as "count"
      FROM "business_follow_events"
      WHERE "reelId" = ${reelId}
        AND "action" = 'FOLLOW'
        AND "createdAt" >= ${from}
        AND "createdAt" <= ${to}
      GROUP BY "createdAt"::date
      ORDER BY "createdAt"::date
    `;

    const total = rows.reduce((sum, r) => sum + Number(r.count), 0);

    const dateMap = new Map(rows.map((r) => [r.date.toISOString().slice(0, 10), Number(r.count)]));
    const dates = this.buildDateRange(from, to);
    const timeseries = dates.map((date) => ({
      date,
      followers: dateMap.get(date) ?? 0,
    }));

    return { total, timeseries };
  }

  // ── Data fetching ──────────────────────────────────────────

  private async countFollowersFromReel(reelId: string, from: Date, to: Date): Promise<number> {
    const [row] = await this.prisma.$queryRaw<[{ count: bigint }]>`
      SELECT COUNT(*) as "count"
      FROM "business_follow_events"
      WHERE "reelId" = ${reelId}
        AND "action" = 'FOLLOW'
        AND "createdAt" >= ${from}
        AND "createdAt" <= ${to}
    `;
    return Number(row.count);
  }

  private fetchDaily(reelId: string, from: Date, to: Date) {
    return this.prisma.reelAnalyticsDaily.findMany({
      where: { reelId, date: { gte: from, lte: to } },
      select: DAILY_SELECT,
    });
  }

  private async countUniqueViewers(reelId: string, from: Date, to: Date): Promise<number> {
    const [row] = await this.prisma.$queryRaw<[{ count: bigint }]>`
      SELECT COUNT(DISTINCT "userId") as "count"
      FROM "reel_unique_views"
      WHERE "reelId" = ${reelId}
        AND "date" >= ${from}
        AND "date" <= ${to}
    `;
    return Number(row.count);
  }

  private async countUniqueViewersBySource(
    reelId: string,
    from: Date,
    to: Date,
  ): Promise<Map<AnalyticsSource, number>> {
    const rows = await this.prisma.$queryRaw<Array<{ source: AnalyticsSource; count: bigint }>>`
      SELECT "source", COUNT(DISTINCT "userId") as "count"
      FROM "reel_unique_views"
      WHERE "reelId" = ${reelId}
        AND "date" >= ${from}
        AND "date" <= ${to}
      GROUP BY "source"
    `;

    const map = new Map<AnalyticsSource, number>();
    for (const row of rows) {
      map.set(row.source, Number(row.count));
    }
    return map;
  }

  private async countUniqueViewersByDate(
    reelId: string,
    from: Date,
    to: Date,
  ): Promise<Map<string, number>> {
    const rows = await this.prisma.$queryRaw<Array<{ date: Date; count: bigint }>>`
      SELECT "date", COUNT(DISTINCT "userId") as "count"
      FROM "reel_unique_views"
      WHERE "reelId" = ${reelId}
        AND "date" >= ${from}
        AND "date" <= ${to}
      GROUP BY "date"
    `;

    const map = new Map<string, number>();
    for (const row of rows) {
      map.set(row.date.toISOString().slice(0, 10), Number(row.count));
    }
    return map;
  }

  // ── Helpers ────────────────────────────────────────────────

  private normalizeRange(range: AnalyticsRangeDto): { from: Date; to: Date } {
    const from = new Date(range.from);
    from.setUTCHours(0, 0, 0, 0);

    const to = new Date(range.to);
    to.setUTCHours(23, 59, 59, 999);

    return { from, to };
  }

  private groupBySource(rows: DailyRow[]): Map<AnalyticsSource, DailyRow[]> {
    const map = new Map<AnalyticsSource, DailyRow[]>();
    for (const row of rows) {
      let group = map.get(row.source);
      if (!group) {
        group = [];
        map.set(row.source, group);
      }
      group.push(row);
    }
    return map;
  }

  private buildDateRange(from: Date, to: Date): string[] {
    const dates: string[] = [];
    const start = new Date(from);
    start.setUTCHours(0, 0, 0, 0);
    const end = new Date(to);
    end.setUTCHours(0, 0, 0, 0);

    for (let d = start.getTime(); d <= end.getTime(); d += DAY_MS) {
      dates.push(new Date(d).toISOString().slice(0, 10));
    }
    return dates;
  }

  private aggregateMetrics(rows: DailyRow[], uniqueViewers: number): MetricsBlock {
    let views = 0;
    let completedViews = 0;
    let totalWatchTime = 0;

    for (const row of rows) {
      views += row.viewsCount;
      completedViews += row.completedViews;
      totalWatchTime += row.totalWatchTime;
    }

    return {
      views,
      uniqueViewers,
      completedViews,
      completionRate: views > 0 ? completedViews / views : 0,
      avgWatchTime: views > 0 ? totalWatchTime / views : 0,
    };
  }
}
