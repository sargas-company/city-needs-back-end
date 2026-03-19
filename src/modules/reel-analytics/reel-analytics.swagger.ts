import { applyDecorators } from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

const dateQueryParams = () =>
  applyDecorators(
    ApiQuery({
      name: 'from',
      required: true,
      example: '2026-03-01',
      description: 'Start date (ISO)',
    }),
    ApiQuery({ name: 'to', required: true, example: '2026-03-17', description: 'End date (ISO)' }),
  );

const commonErrors = () =>
  applyDecorators(
    ApiUnauthorizedResponse({ description: 'Unauthorized' }),
    ApiForbiddenResponse({ description: 'You do not own this reel' }),
    ApiNotFoundResponse({ description: 'Reel not found' }),
  );

// ============================================================
// GET /analytics/reels/:reelId/summary
// ============================================================

export function SwaggerGetSummary() {
  return applyDecorators(
    ApiOperation({
      summary: 'Get reel analytics summary',
      description: 'Returns total metrics and breakdown by source for a given date range.',
    }),
    dateQueryParams(),
    ApiOkResponse({
      description: 'Analytics summary',
      schema: {
        example: {
          code: 200,
          data: {
            total: {
              views: 1250,
              uniqueViewers: 980,
              completedViews: 870,
              completionRate: 0.696,
              avgWatchTime: 12.4,
              followersFromReel: 42,
            },
            bySource: {
              SEARCH: {
                views: 500,
                uniqueViewers: 420,
                completedViews: 350,
                completionRate: 0.7,
                avgWatchTime: 11.2,
              },
              CATEGORIES: {
                views: 300,
                uniqueViewers: 250,
                completedViews: 220,
                completionRate: 0.733,
                avgWatchTime: 13.1,
              },
              REELS: {
                views: 450,
                uniqueViewers: 310,
                completedViews: 300,
                completionRate: 0.667,
                avgWatchTime: 12.8,
              },
            },
          },
          message: 'Reel analytics summary',
        },
      },
    }),
    commonErrors(),
  );
}

// ============================================================
// GET /analytics/reels/:reelId/timeseries
// ============================================================

export function SwaggerGetTimeseries() {
  return applyDecorators(
    ApiOperation({
      summary: 'Get reel analytics timeseries',
      description:
        'Returns daily metrics for a given date range. Days without data are filled with zeros.',
    }),
    dateQueryParams(),
    ApiOkResponse({
      description: 'Daily analytics timeseries',
      schema: {
        example: {
          code: 200,
          data: [
            {
              date: '2026-03-01',
              views: 120,
              uniqueViewers: 95,
              completedViews: 80,
              completionRate: 0.667,
              avgWatchTime: 11.5,
            },
            {
              date: '2026-03-02',
              views: 0,
              uniqueViewers: 0,
              completedViews: 0,
              completionRate: 0,
              avgWatchTime: 0,
            },
          ],
          message: 'Reel analytics timeseries',
        },
      },
    }),
    commonErrors(),
  );
}

// ============================================================
// GET /analytics/reels/:reelId/followers
// ============================================================

export function SwaggerGetFollowers() {
  return applyDecorators(
    ApiOperation({
      summary: 'Get follower growth from reel',
      description:
        'Returns total followers gained from this reel and a daily timeseries for a given date range.',
    }),
    dateQueryParams(),
    ApiOkResponse({
      description: 'Follower growth timeseries',
      schema: {
        example: {
          code: 200,
          data: {
            total: 42,
            timeseries: [
              { date: '2026-03-01', followers: 5 },
              { date: '2026-03-02', followers: 12 },
              { date: '2026-03-03', followers: 0 },
            ],
          },
          message: 'Follower growth from reel',
        },
      },
    }),
    commonErrors(),
  );
}

// ============================================================
// GET /analytics/reels/:reelId/sources
// ============================================================

export function SwaggerGetSources() {
  return applyDecorators(
    ApiOperation({
      summary: 'Get reel analytics by source',
      description: 'Returns aggregated metrics grouped by traffic source for a given date range.',
    }),
    dateQueryParams(),
    ApiOkResponse({
      description: 'Analytics breakdown by source',
      schema: {
        example: {
          code: 200,
          data: [
            {
              source: 'SEARCH',
              views: 500,
              uniqueViewers: 420,
              completedViews: 350,
              completionRate: 0.7,
              avgWatchTime: 11.2,
            },
            {
              source: 'CATEGORIES',
              views: 300,
              uniqueViewers: 250,
              completedViews: 220,
              completionRate: 0.733,
              avgWatchTime: 13.1,
            },
            {
              source: 'REELS',
              views: 450,
              uniqueViewers: 310,
              completedViews: 300,
              completionRate: 0.667,
              avgWatchTime: 12.8,
            },
          ],
          message: 'Reel analytics by source',
        },
      },
    }),
    commonErrors(),
  );
}
