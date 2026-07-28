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
 * POPULAR sorting
 *
 * Premium businesses always rank first; within each tier:
 * popularity = COUNT(bookings) in last 30 days
 * deterministic cursor: (isPremium, popularity, id)
 *
 * isVerified is returned for display only (badge), never used in ORDER BY/cursor.
 */
export function buildPopularBusinessesSql(
  query: NormalizedBusinessesQuery,
  decodedCursor: {
    values: {
      isPremium: number;
      popularity: number;
      id: string;
    };
  } | null,
): SqlBuilderResult<{
  id: string;
  isPremium: boolean;
  popularity: number;
  isVerified: boolean;
}> {
  const { limit, openNow, lat, lng, radiusMeters, userId } = query;
  const needsDistance = radiusMeters !== undefined;

  const fromDate = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  const distanceSql =
    needsDistance && lat !== undefined && lng !== undefined ? buildDistanceSql(lat, lng) : null;

  const { leftJoin: isSavedJoin, selectExpr: isSavedExpr } = buildIsSavedSql(userId, 'b');
  const isPremiumExpr = buildIsPremiumSql('b', BILLING_GRACE_PERIOD_DAYS);
  const isVerifiedExpr = buildIsVerifiedSql('b');

  const cursorCondition = decodedCursor
    ? Prisma.sql`
      HAVING
        sub."isPremium" < ${decodedCursor.values.isPremium}
        OR (
          sub."isPremium" = ${decodedCursor.values.isPremium}
          AND (
            COUNT(sub.booking_id) < ${decodedCursor.values.popularity}
            OR (
              COUNT(sub.booking_id) = ${decodedCursor.values.popularity}
              AND sub.id < ${decodedCursor.values.id}
            )
          )
        )
    `
    : Prisma.empty;

  const sql = Prisma.sql`
    SELECT
      sub.id,
      sub."isPremium",
      sub."isVerified",
      COUNT(sub.booking_id)::int AS popularity
      ${needsDistance ? Prisma.sql`, sub.distance` : Prisma.empty},
      sub."isSaved"
    FROM (
      SELECT
        b.id,
        book.id AS booking_id
        ${needsDistance ? Prisma.sql`, ${distanceSql} AS distance` : Prisma.empty},
        ${isSavedExpr} AS "isSaved",
        ${isPremiumExpr} AS "isPremium",
        ${isVerifiedExpr} AS "isVerified"
      FROM businesses b
      LEFT JOIN bookings book
        ON book."businessId" = b.id
        AND book.status IN ('CONFIRMED', 'COMPLETED')
        AND book."createdAt" >= ${fromDate}
      ${needsDistance ? Prisma.sql`JOIN locations l ON l."businessId" = b.id` : Prisma.empty}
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
        ${needsDistance ? Prisma.sql`AND ${distanceSql} <= ${radiusMeters}` : Prisma.empty}
    ) sub

    GROUP BY sub.id ${needsDistance ? Prisma.sql`, sub.distance` : Prisma.empty}, sub."isSaved", sub."isPremium", sub."isVerified"
    ${cursorCondition}

    ORDER BY sub."isPremium" DESC, popularity DESC, sub.id DESC
    LIMIT ${limit + 1}
  `;

  return {
    sql,
    extractCursorValues: (row) => ({
      isPremium: row.isPremium ? 1 : 0,
      popularity: row.popularity,
      id: row.id,
    }),
  };
}
