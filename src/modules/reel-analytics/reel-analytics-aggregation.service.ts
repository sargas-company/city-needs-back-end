import { Injectable, Logger } from '@nestjs/common';
import { AnalyticsSource, Prisma } from '@prisma/client';
import { PrismaService } from 'src/prisma/prisma.service';

const CURSOR_KEY = 'reel_views';
const BATCH_SIZE = 5000;
const UNIQUE_VIEWERS_CHUNK_SIZE = 250;
const UPSERT_CONCURRENCY = 50;

interface RawEventRow {
  reelId: string;
  date: Date;
  source: AnalyticsSource | null;
  watchTimeSec: number;
  completed: boolean;
  createdAt: Date;
}

interface AggregateKey {
  reelId: string;
  date: Date;
  source: AnalyticsSource;
}

interface AggregateValue {
  viewsCount: number;
  completedViews: number;
  totalWatchTime: number;
}

interface UniqueViewerCount {
  reelId: string;
  date: Date;
  source: AnalyticsSource;
  count: bigint;
}

@Injectable()
export class ReelAnalyticsAggregationService {
  private readonly logger = new Logger(ReelAnalyticsAggregationService.name);

  constructor(private readonly prisma: PrismaService) {}

  async aggregate(): Promise<void> {
    let cursor = await this.getCursor();
    let totalEvents = 0;
    let totalGroups = 0;

    this.logger.debug(`Aggregation starting from cursor: ${cursor.toISOString()}`);

    while (true) {
      const events = await this.fetchEvents(cursor);

      if (events.length === 0) {
        break;
      }

      const batchCursor = events[events.length - 1].createdAt;

      // Guard against infinite loop when all events share the same createdAt
      if (batchCursor.getTime() <= cursor.getTime()) {
        this.logger.warn(
          `Cursor did not advance (stuck at ${cursor.toISOString()}), breaking to avoid infinite loop`,
        );
        break;
      }

      this.logger.debug(
        `Processing batch: ${events.length} events, range ${cursor.toISOString()} → ${batchCursor.toISOString()}`,
      );

      // 1. Bulk insert unique viewers directly from raw events
      await this.insertUniqueViewers(cursor, batchCursor);

      // 2. Group events for aggregate metrics (no viewers in memory)
      const groups = this.groupEvents(events);

      // 3. Fetch unique viewer counts (chunked)
      const uniqueCountsMap = await this.fetchUniqueViewerCounts(groups);

      // 4. Upsert daily aggregates (batched concurrency)
      const groupEntries = [...groups.values()];
      for (let i = 0; i < groupEntries.length; i += UPSERT_CONCURRENCY) {
        const chunk = groupEntries.slice(i, i + UPSERT_CONCURRENCY);
        await Promise.all(
          chunk.map((group) => {
            const countKey = `${group.key.reelId}:${group.key.date.toISOString().slice(0, 10)}:${group.key.source}`;
            const uniqueViewers = uniqueCountsMap.get(countKey) ?? 0;
            return this.upsertDailyAggregate(group.key, group.value, uniqueViewers);
          }),
        );
      }

      // 5. Update cursor after each batch
      await this.updateCursor(batchCursor);
      cursor = batchCursor;

      totalEvents += events.length;
      totalGroups += groups.size;

      if (events.length < BATCH_SIZE) {
        break;
      }
    }

    if (totalEvents === 0) {
      this.logger.debug('No new events to aggregate');
      return;
    }

    this.logger.log(
      `Aggregation complete: ${totalEvents} events → ${totalGroups} groups, cursor → ${cursor.toISOString()}`,
    );
  }

  private async getCursor(): Promise<Date> {
    const cursor = await this.prisma.analyticsCursor.findUnique({
      where: { key: CURSOR_KEY },
    });
    return cursor?.lastProcessedAt ?? new Date(0);
  }

  private async updateCursor(lastProcessedAt: Date): Promise<void> {
    await this.prisma.analyticsCursor.upsert({
      where: { key: CURSOR_KEY },
      update: { lastProcessedAt },
      create: { key: CURSOR_KEY, lastProcessedAt },
    });
  }

  private async fetchEvents(cursor: Date): Promise<RawEventRow[]> {
    return this.prisma.$queryRaw<RawEventRow[]>`
      SELECT "reelId", "watchTimeSec", "completed", "source", "createdAt",
             DATE("createdAt") AS "date"
      FROM "reel_view_events"
      WHERE "createdAt" > ${cursor}
      ORDER BY "createdAt" ASC
      LIMIT ${BATCH_SIZE}
    `;
  }

  private async insertUniqueViewers(cursorFrom: Date, cursorTo: Date): Promise<void> {
    await this.prisma.$executeRaw`
      INSERT INTO "reel_unique_views" ("id", "reelId", "userId", "date", "source")
      SELECT gen_random_uuid(), "reelId", "viewerUserId", DATE("createdAt"),
             COALESCE("source", 'REELS'::"AnalyticsSource")
      FROM "reel_view_events"
      WHERE "createdAt" > ${cursorFrom}
        AND "createdAt" <= ${cursorTo}
        AND "viewerUserId" IS NOT NULL
      ON CONFLICT ("reelId", "userId", "date", "source") DO NOTHING
    `;
  }

  private groupEvents(
    events: RawEventRow[],
  ): Map<string, { key: AggregateKey; value: AggregateValue }> {
    const groups = new Map<string, { key: AggregateKey; value: AggregateValue }>();

    for (const event of events) {
      const source = event.source ?? AnalyticsSource.REELS;
      const dateStr = event.date.toISOString().split('T')[0];
      const mapKey = `${event.reelId}:${dateStr}:${source}`;

      let group = groups.get(mapKey);
      if (!group) {
        group = {
          key: { reelId: event.reelId, date: event.date, source },
          value: { viewsCount: 0, completedViews: 0, totalWatchTime: 0 },
        };
        groups.set(mapKey, group);
      }

      group.value.viewsCount++;
      if (event.completed) group.value.completedViews++;
      group.value.totalWatchTime += event.watchTimeSec;
    }

    return groups;
  }

  private async fetchUniqueViewerCounts(
    groups: Map<string, { key: AggregateKey; value: AggregateValue }>,
  ): Promise<Map<string, number>> {
    const pairs = [...groups.values()].map((g) => g.key);

    if (pairs.length === 0) {
      return new Map();
    }

    const result = new Map<string, number>();

    // Process in chunks to avoid huge IN clauses
    for (let i = 0; i < pairs.length; i += UNIQUE_VIEWERS_CHUNK_SIZE) {
      const chunk = pairs.slice(i, i + UNIQUE_VIEWERS_CHUNK_SIZE);

      const conditions = chunk.map(
        (p) => Prisma.sql`(${p.reelId}, ${p.date}::date, ${p.source}::"AnalyticsSource")`,
      );

      const rows = await this.prisma.$queryRaw<UniqueViewerCount[]>`
        SELECT "reelId", "date", "source", COUNT(*) as "count"
        FROM "reel_unique_views"
        WHERE ("reelId", "date", "source") IN (${Prisma.join(conditions)})
        GROUP BY "reelId", "date", "source"
      `;

      for (const row of rows) {
        const key = `${row.reelId}:${row.date.toISOString().slice(0, 10)}:${row.source}`;
        result.set(key, Number(row.count));
      }
    }

    return result;
  }

  private async upsertDailyAggregate(
    key: AggregateKey,
    value: AggregateValue,
    uniqueViewers: number,
  ): Promise<void> {
    await this.prisma.reelAnalyticsDaily.upsert({
      where: {
        reelId_date_source: {
          reelId: key.reelId,
          date: key.date,
          source: key.source,
        },
      },
      create: {
        reelId: key.reelId,
        date: key.date,
        source: key.source,
        viewsCount: value.viewsCount,
        uniqueViewers,
        completedViews: value.completedViews,
        totalWatchTime: value.totalWatchTime,
      },
      update: {
        viewsCount: { increment: value.viewsCount },
        completedViews: { increment: value.completedViews },
        totalWatchTime: { increment: value.totalWatchTime },
        uniqueViewers,
      },
    });
  }
}
