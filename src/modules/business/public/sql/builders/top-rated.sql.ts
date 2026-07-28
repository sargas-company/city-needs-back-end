import { Prisma } from '@prisma/client';
import { BILLING_GRACE_PERIOD_DAYS } from 'src/modules/billing/config/billing-grace-period.config';

import { SqlBuilderResult } from './types';
import { NormalizedBusinessesQuery } from '../../query/normalize-businesses-query';
import { buildAvailabilitySql } from '../fragments/availability.sql';
import { buildBaseBusinessFiltersSql } from '../fragments/base-business-filters.sql';
import { buildBusinessPriceFilterSql } from '../fragments/business-price-filter.sql';
import { buildDistanceSql } from '../fragments/distance.sql';
import { buildIsPremiumSql } from '../fragments/is-premium.sql';
import { buildIsSavedSql } from '../fragments/is-saved.sql';
import { buildIsVerifiedSql } from '../fragments/is-verified.sql';
import { buildOpenNowSql } from '../fragments/open-now.sql';
import { buildServiceSearchSql } from '../fragments/service-search.sql';

/**
 * TOP_RATED sorting
 *
 * Order:
 *  - isPremium DESC
 *  - ratingAvg DESC
 *  - ratingCount DESC
 *  - id DESC
 *
 * Cursor:
 *  (isPremium, ratingAvg, ratingCount, id)
 *
 * distance is returned ONLY when withinKm is used
 * isVerified is returned for display only (badge), never used in ORDER BY/cursor.
 */
export function buildTopRatedBusinessesSql(
  query: NormalizedBusinessesQuery,
  decodedCursor: {
    values: {
      isPremium: number;
      ratingAvg: number;
      ratingCount: number;
      id: string;
    };
  } | null,
): SqlBuilderResult<{
  id: string;
  isPremium: boolean;
  ratingAvg: number;
  ratingCount: number;
  distance?: number;
  isVerified: boolean;
}> {
  const { limit, openNow, lat, lng, radiusMeters, userId } = query;

  const needsDistance = radiusMeters !== undefined;
  const distanceSql =
    needsDistance && lat !== undefined && lng !== undefined ? buildDistanceSql(lat, lng) : null;

  const { leftJoin: isSavedJoin, selectExpr: isSavedExpr } = buildIsSavedSql(userId, 'b');
  const isPremiumExpr = buildIsPremiumSql('b', BILLING_GRACE_PERIOD_DAYS);
  const isVerifiedExpr = buildIsVerifiedSql('b');

  /**
   * Cursor condition (applied on outer query)
   */
  const cursorCondition = decodedCursor
    ? Prisma.sql`
        WHERE
          sub."isPremium" < ${decodedCursor.values.isPremium}
          OR (
            sub."isPremium" = ${decodedCursor.values.isPremium}
            AND (
              sub."ratingAvg" < ${decodedCursor.values.ratingAvg}
              OR (
                sub."ratingAvg" = ${decodedCursor.values.ratingAvg}
                AND sub."ratingCount" < ${decodedCursor.values.ratingCount}
              )
              OR (
                sub."ratingAvg" = ${decodedCursor.values.ratingAvg}
                AND sub."ratingCount" = ${decodedCursor.values.ratingCount}
                AND sub.id < ${decodedCursor.values.id}
              )
            )
          )
      `
    : Prisma.empty;

  /**
   * IMPORTANT:
   * - ratings come from inner query
   * - distance is calculated ONLY in outer query
   */
  const sql = Prisma.sql`
    SELECT
      sub.id,
      sub."isPremium",
      sub."isVerified",
      sub."ratingAvg",
      sub."ratingCount"
      ${distanceSql ? Prisma.sql`, ${distanceSql} AS distance` : Prisma.empty},
      sub."isSaved"
    FROM (
      SELECT
        b.id,
        b."ratingAvg",
        b."ratingCount",
        ${isSavedExpr} AS "isSaved",
        ${isPremiumExpr} AS "isPremium",
        ${isVerifiedExpr} AS "isVerified"
      FROM businesses b
      ${isSavedJoin}

      WHERE b.status = 'ACTIVE'
        ${buildBaseBusinessFiltersSql(query)}
        ${openNow ? buildOpenNowSql('b') : Prisma.empty}
        ${
          query.availabilityDate
            ? buildAvailabilitySql(query, 'b')
            : buildServiceSearchSql(query, 'b')
        }
        ${buildBusinessPriceFilterSql(query)}
    ) sub
    ${distanceSql ? Prisma.sql`JOIN locations l ON l."businessId" = sub.id` : Prisma.empty}
    ${cursorCondition}
    ${
      distanceSql && radiusMeters ? Prisma.sql`AND ${distanceSql} <= ${radiusMeters}` : Prisma.empty
    }

    ORDER BY
      sub."isPremium" DESC,
      sub."ratingAvg" DESC,
      sub."ratingCount" DESC,
      sub.id DESC

    LIMIT ${limit + 1}
  `;

  return {
    sql,
    extractCursorValues: (row) => ({
      isPremium: row.isPremium ? 1 : 0,
      ratingAvg: row.ratingAvg,
      ratingCount: row.ratingCount,
      id: row.id,
    }),
  };
}
