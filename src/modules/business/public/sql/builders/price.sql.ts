import { Prisma } from '@prisma/client';
import { BILLING_GRACE_PERIOD_DAYS } from 'src/modules/billing/config/billing-grace-period.config';

import { SqlBuilderResult } from './types';
import { BusinessSort } from '../../dto/business-sort.enum';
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
 * PRICE_ASC / PRICE_DESC sorting
 *
 * Premium businesses always rank first; within each tier:
 *
 * With search:
 *   - service-matched businesses come first, sorted by MIN(matched service price)
 *   - name-matched businesses come second, sorted by business.price
 *   - deterministic cursor: (isPremium, hasServiceMatch, price, id)
 *
 * Without search:
 *   - price = business.price (owner-set average price)
 *   - deterministic cursor: (isPremium, price, id)
 *
 * distance is returned ONLY when withinKm is used
 */
export function buildPriceBusinessesSql(
  query: NormalizedBusinessesQuery,
  decodedCursor: {
    values: {
      isPremium: number;
      hasServiceMatch?: number;
      price: number | null;
      id: string;
    };
  } | null,
): SqlBuilderResult<{
  id: string;
  isPremium: boolean;
  price: number | null;
  hasServiceMatch?: number;
  distance?: number;
  isVerified: boolean;
}> {
  const { limit, openNow, sort, lat, lng, radiusMeters, userId } = query;

  const isAsc = sort === BusinessSort.PRICE_ASC;

  const needsDistance = radiusMeters !== undefined;
  const distanceSql =
    needsDistance && lat !== undefined && lng !== undefined ? buildDistanceSql(lat, lng) : null;

  const { leftJoin: isSavedJoin, selectExpr: isSavedExpr } = buildIsSavedSql(userId, 'b');
  const isPremiumExpr = buildIsPremiumSql('b', BILLING_GRACE_PERIOD_DAYS);
  const isVerifiedExpr = buildIsVerifiedSql('b');

  const hasSearch = !!query.search;

  const searchPattern = hasSearch ? '%' + query.search + '%' : null;

  /**
   * Cursor condition (applied on outer query)
   */
  const cursorCondition = buildPriceCursorCondition(decodedCursor, isAsc, hasSearch);

  const innerSql = hasSearch
    ? Prisma.sql`
        SELECT
          b.id,
          COALESCE(MIN(s.price), b.price)::int AS price,
          CASE WHEN COUNT(s.id) > 0 THEN 1 ELSE 0 END AS "hasServiceMatch",
          ${isSavedExpr} AS "isSaved",
          ${isPremiumExpr} AS "isPremium",
          ${isVerifiedExpr} AS "isVerified"
        FROM businesses b
        LEFT JOIN business_services s
          ON s."businessId" = b.id
          AND s.status = 'ACTIVE'
          AND s.name ILIKE ${searchPattern}
        ${isSavedJoin}

        WHERE b.status = 'ACTIVE'
          ${buildBaseBusinessFiltersSql(query)}
          ${openNow ? buildOpenNowSql('b') : Prisma.empty}
          ${
            query.availabilityDate
              ? buildAvailabilitySql(query, 'b')
              : buildServiceSearchSql(query, 'b')
          }

        -- b.id is the primary key, so Postgres's functional-dependency rule already
        -- allows the SELECT list to use any businesses column (b.price) and any
        -- subquery correlated on b (isPremium/isVerified) without listing them here.
        -- sb.id has to be grouped explicitly — it belongs to another table; the
        -- @@unique([userId, businessId]) on SavedBusiness keeps it to one row per
        -- business, so this cannot multiply rows. Never inline isSavedExpr here: it
        -- collapses to the bare constant FALSE for anonymous users, and Postgres
        -- rejects constants in GROUP BY (they read as SELECT-column ordinals).
        GROUP BY b.id${userId ? Prisma.sql`, sb.id` : Prisma.empty}
      `
    : Prisma.sql`
        SELECT
          b.id,
          b.price,
          ${isSavedExpr} AS "isSaved",
          ${isPremiumExpr} AS "isPremium",
          ${isVerifiedExpr} AS "isVerified"
        FROM businesses b
        ${isSavedJoin}

        WHERE b.status = 'ACTIVE'
          ${buildBaseBusinessFiltersSql(query)}
          ${openNow ? buildOpenNowSql('b') : Prisma.empty}
          ${buildBusinessPriceFilterSql(query)}
      `;

  /**
   * Outer query: shared between both branches
   * - distance is calculated ONLY in outer query
   */
  const sql = Prisma.sql`
    SELECT
      sub.id,
      sub."isPremium",
      sub."isVerified",
      sub.price
      ${hasSearch ? Prisma.sql`, sub."hasServiceMatch"` : Prisma.empty}
      ${distanceSql ? Prisma.sql`, ${distanceSql} AS distance` : Prisma.empty},
      sub."isSaved"
    FROM (
      ${innerSql}
    ) sub
    ${distanceSql ? Prisma.sql`JOIN locations l ON l."businessId" = sub.id` : Prisma.empty}
    ${cursorCondition}
    ${
      distanceSql && radiusMeters ? Prisma.sql`AND ${distanceSql} <= ${radiusMeters}` : Prisma.empty
    }

    ORDER BY
      sub."isPremium" DESC,
      ${hasSearch ? Prisma.sql`sub."hasServiceMatch" DESC,` : Prisma.empty}
      sub.price ${isAsc ? Prisma.sql`ASC` : Prisma.sql`DESC`} NULLS LAST,
      sub.id DESC

    LIMIT ${limit + 1}
  `;

  return {
    sql,
    extractCursorValues: (row): Record<string, number | string | null> => {
      if (hasSearch) {
        return {
          isPremium: row.isPremium ? 1 : 0,
          hasServiceMatch: row.hasServiceMatch ?? 0,
          price: row.price,
          id: row.id,
        };
      }
      return {
        isPremium: row.isPremium ? 1 : 0,
        price: row.price,
        id: row.id,
      };
    },
  };
}

/**
 * Builds cursor condition for price sorting.
 *
 * With search: 4-column cursor (isPremium DESC, hasServiceMatch DESC, price ASC/DESC, id DESC)
 * Without search: 3-column cursor (isPremium DESC, price ASC/DESC, id DESC)
 */
function buildPriceCursorCondition(
  decodedCursor: {
    values: {
      isPremium: number;
      hasServiceMatch?: number;
      price: number | null;
      id: string;
    };
  } | null,
  isAsc: boolean,
  hasSearch: boolean,
): Prisma.Sql {
  if (!decodedCursor) return Prisma.empty;

  const { isPremium, price, id } = decodedCursor.values;
  const priceOp = isAsc ? Prisma.sql`>` : Prisma.sql`<`;

  // `price ASC/DESC NULLS LAST` puts NULL-price rows after all non-null ones regardless of
  // direction, so pagination must mirror that: once the cursor row has a price, every
  // NULL-price row still qualifies as "later"; once the cursor itself is NULL, only other
  // NULL-price rows (tie-broken by id) remain.
  const samePriceGroupCondition =
    price === null
      ? Prisma.sql`sub.price IS NULL AND sub.id < ${id}`
      : Prisma.sql`
          sub.price IS NULL
          OR sub.price ${priceOp} ${price}
          OR (sub.price = ${price} AND sub.id < ${id})
        `;

  if (!hasSearch) {
    return Prisma.sql`
      WHERE
        sub."isPremium" < ${isPremium}
        OR (
          sub."isPremium" = ${isPremium}
          AND (${samePriceGroupCondition})
        )
    `;
  }

  const hsm = decodedCursor.values.hasServiceMatch ?? 1;

  return Prisma.sql`
    WHERE
      sub."isPremium" < ${isPremium}
      OR (
        sub."isPremium" = ${isPremium}
        AND (
          sub."hasServiceMatch" < ${hsm}
          OR (
            sub."hasServiceMatch" = ${hsm}
            AND (${samePriceGroupCondition})
          )
        )
      )
  `;
}
