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
 * NEARBY sorting
 *
 * Distance-based ordering (meters) — kept as pure distance order on purpose:
 * Premium ranking must not override proximity here.
 * Deterministic cursor: (distance, id)
 *
 * Order:
 *  - distance ASC
 *  - id DESC
 *
 * isPremium/isVerified are returned for display only (badges), never used in ORDER BY/cursor.
 */
export function buildNearbyBusinessesSql(
  query: NormalizedBusinessesQuery,
  decodedCursor: {
    values: {
      distance: number;
      id: string;
    };
  } | null,
): SqlBuilderResult<{
  id: string;
  distance: number;
  isPremium: boolean;
  isVerified: boolean;
}> {
  const { lat, lng, limit, openNow, radiusMeters, userId } = query;

  // lat/lng presence already validated
  const latitude = lat!;
  const longitude = lng!;

  const distanceSql = buildDistanceSql(latitude, longitude);

  const { leftJoin: isSavedJoin, selectExpr: isSavedExpr } = buildIsSavedSql(userId, 'b');
  const isPremiumExpr = buildIsPremiumSql('b', BILLING_GRACE_PERIOD_DAYS);
  const isVerifiedExpr = buildIsVerifiedSql('b');

  /**
   * Optional radius filter (withinKm)
   */
  const radiusCondition = radiusMeters
    ? Prisma.sql`AND ${distanceSql} <= ${radiusMeters}`
    : Prisma.empty;

  /**
   * Cursor condition must be applied
   * to already computed distance
   */
  const cursorCondition = decodedCursor
    ? Prisma.sql`
        WHERE
          sub.distance > ${decodedCursor.values.distance}
          OR (
            sub.distance = ${decodedCursor.values.distance}
            AND sub.id < ${decodedCursor.values.id}
          )
      `
    : Prisma.empty;

  const sql = Prisma.sql`
    SELECT
      sub.id,
      sub.distance,
      sub."isSaved",
      sub."isPremium",
      sub."isVerified"
    FROM (
      SELECT
        b.id,
        ${distanceSql} AS distance,
        ${isSavedExpr} AS "isSaved",
        ${isPremiumExpr} AS "isPremium",
        ${isVerifiedExpr} AS "isVerified"
      FROM businesses b
      JOIN locations l ON l."businessId" = b.id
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
        ${radiusCondition}
    ) sub
    ${cursorCondition}
    ORDER BY
      sub.distance ASC,
      sub.id DESC
    LIMIT ${limit + 1}
  `;

  return {
    sql,
    extractCursorValues: (row) => ({
      distance: row.distance,
      id: row.id,
    }),
    // NOTE: isPremium intentionally excluded from cursor values — nearby stays pure distance order.
  };
}
