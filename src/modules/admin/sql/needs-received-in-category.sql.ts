import { Prisma } from '@prisma/client';
import { withinServiceAreaSql } from 'src/common/sql/geo-distance.sql';

import type { GeoPointSql } from 'src/common/sql/geo-distance.sql';

/** The need row, aliased `n` by every caller. */
const NEED_POINT: GeoPointSql = { lat: Prisma.raw('n.lat'), lng: Prisma.raw('n.lng') };

/** One row of the business's service-area history, as unpacked below. */
const SNAPSHOT_POINT: GeoPointSql = { lat: Prisma.raw('area.lat'), lng: Prisma.raw('area.lng') };

const SNAPSHOT_SERVICE_AREA = {
  type: Prisma.raw('area."serviceAreaType"'),
  radiusKm: Prisma.raw('area."serviceRadiusKm"'),
};

/** Column references of the business row in the caller's query. */
export interface NeedsReceivedBusinessSql {
  id: Prisma.Sql;
  createdAt: Prisma.Sql;
  /** `businesses.categoryId`: the primary category. */
  categoryId: Prisma.Sql;
  /** `businesses.primaryCategorySince`: NULL while the primary is the one it registered with. */
  primaryCategorySince: Prisma.Sql;
  /** The current location, used only for a business with no service-area history. */
  point: GeoPointSql;
  serviceArea: { type: Prisma.Sql; radiusKm: Prisma.Sql };
}

/**
 * The periods the business was ACTIVE, as `"validFrom"` / `"validTo"` rows; `"validTo"` is NULL
 * for the one still running. Ties in `validFrom` are broken by `seq`, the order the trigger wrote
 * them in.
 *
 * A business with no status history at all -- a row inserted with its triggers disabled, as a
 * data-only restore does -- is one period open on both ends: the old behaviour, not a zero, the
 * same rule as for a missing service-area history.
 */
function activeIntervalsSql(businessId: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`
    SELECT s."validFrom", s."validTo"
      FROM (
        SELECT h.status, h."validFrom",
               LEAD(h."validFrom") OVER (ORDER BY h."validFrom", h.seq) AS "validTo"
          FROM business_status_history h
         WHERE h."businessId" = ${businessId}
      ) s
     WHERE s.status = 'ACTIVE'
    UNION ALL
    SELECT '-infinity'::timestamp, NULL::timestamp
     WHERE NOT EXISTS (
       SELECT 1 FROM business_status_history h WHERE h."businessId" = ${businessId}
     )
  `;
}

/**
 * Whether the business received need `n` through its primary category: the category half of
 * the activity report's `needsReceived`. The needs it received any other way -- a related
 * service, an additional subcategory, a whole section -- are in `need_business_exposures`.
 *
 * Also what `changeBusinessCategories` copies into `need_business_exposures` right before it
 * replaces the primary: nothing else records those needs, and the report would lose them the
 * moment the category stops matching. One definition, so the copy is exactly what the report
 * counted.
 *
 * Counted only for the time the business was ACTIVE, per `business_status_history`: dispatch and
 * matching reach no other status, so a business pending approval or suspended received nothing
 * in that time. The other two ways a need counts are written only for an ACTIVE business, so
 * they need no such check.
 *
 * The author guard is not in here: the report applies it once over all three ways a need
 * counts, and the copy applies it itself.
 *
 * @param business column references of the business row; the need is aliased `n`.
 */
export function buildNeedReceivedInCategorySql(business: NeedsReceivedBusinessSql): Prisma.Sql {
  return Prisma.sql`(
    n."categoryId" = ${business.categoryId}
    -- A need counts once it could have reached the business: created after it registered, or
    -- still unexpired at that moment (needs live 24h, so a new business inherits at most a day
    -- of backlog -- exactly what its marketplace showed it on day one).
    AND n."expiresAt" > ${business.createdAt}
    -- Only needs still reachable once the category became primary. The needs of the previous
    -- primary are in need_business_exposures by then; without this bound the business would
    -- also collect every past need of its new category it never saw. NULL -- the category it
    -- registered with -- leaves the registration bound above as the only one.
    AND (
      ${business.primaryCategorySince} IS NULL
      OR LEAST(n."inProgressAt", n."closedAt", n."expiresAt") > ${business.primaryCategorySince}
    )
    -- Counted if the need fell inside this business's area at a moment the business was ACTIVE,
    -- at any point while the need was alive -- not only at the instant it was created. The two
    -- differ in one direction only: a business that widens its radius while a need is still
    -- running really does see that need appear in its marketplace feed (NeedService.getNearbyNeeds
    -- filters on expiresAt > NOW() and the *current* area), and the report has to agree.
    --
    -- Still immune to rewriting, which is the point of both history tables: once a need has
    -- expired, no later change can overlap its window, so nothing moves it in or out. Narrowing
    -- the radius or suspending the business afterwards leaves it counted, widening or
    -- reactivating does not add it.
    --
    -- No explicit lat/lng guard: without a location the distance is NULL and the predicate
    -- never holds, while a REMOTE business needs no location.
    AND (
      EXISTS (
        SELECT 1
          FROM (
            -- Each snapshot runs until the next one starts; the newest runs open-ended.
            -- createdAt and id only break ties, so two changes within the same millisecond
            -- still order deterministically.
            SELECT h."serviceAreaType", h."serviceRadiusKm", h.lat, h.lng, h."validFrom",
                   LEAD(h."validFrom") OVER (
                     ORDER BY h."validFrom", h."createdAt", h.id
                   ) AS "validTo"
              FROM business_service_area_history h
             WHERE h."businessId" = ${business.id}
          ) area
         CROSS JOIN (${activeIntervalsSql(business.id)}) active
         -- Three half-open intervals must share a moment: the snapshot, the ACTIVE period and
         -- the need's window, so a snapshot that starts exactly when a need stops being
         -- reachable does not count as having seen it. GREATEST and LEAST skip NULLs, and an
         -- open-ended interval has a NULL end.
         --
         -- The need's window ends at whichever came first: it was cancelled or completed
         -- (closedAt), its offer was accepted and it left the feed (inProgressAt), or it simply
         -- ran out (expiresAt). inProgressAt is in here as much to name that moment as to
         -- protect closedAt from being overwritten later -- cancelling an IN_PROGRESS need
         -- stamps closedAt a second time, and the earliest of the three still wins. LEAST skips
         -- NULLs, so an open need falls through to expiresAt on its own.
         WHERE GREATEST(area."validFrom", active."validFrom", n."createdAt")
                 < LEAST(n."inProgressAt", n."closedAt", n."expiresAt", area."validTo", active."validTo")
           AND ${withinServiceAreaSql(SNAPSHOT_POINT, NEED_POINT, SNAPSHOT_SERVICE_AREA)}
      )
      -- A business with no area history at all. That should not happen -- the migration seeded
      -- every existing row and onboarding writes one per business -- but one inserted straight
      -- into the database by a bulk import would have none, and measuring it against its current
      -- area is the old behaviour, not a zero. Its ACTIVE periods still apply.
      OR (
        NOT EXISTS (
          SELECT 1 FROM business_service_area_history h WHERE h."businessId" = ${business.id}
        )
        AND EXISTS (
          SELECT 1
            FROM (${activeIntervalsSql(business.id)}) active
           WHERE GREATEST(active."validFrom", n."createdAt")
                   < LEAST(n."inProgressAt", n."closedAt", n."expiresAt", active."validTo")
        )
        AND ${withinServiceAreaSql(business.point, NEED_POINT, business.serviceArea)}
      )
    )
  )`;
}
