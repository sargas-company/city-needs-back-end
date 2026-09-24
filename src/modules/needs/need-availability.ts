// src/modules/needs/need-availability.ts

import { NeedStatus, Prisma, ServiceAreaType } from '@prisma/client';
import { withinServiceAreaSql } from 'src/common/sql/geo-distance.sql';
import { buildCategoryMatchSql } from 'src/modules/notifications/need-business-match.sql';
import { PrismaService } from 'src/prisma/prisma.service';

import { NEED_ACTIVE_STATUSES } from './need-status.constants';

import type { GeoPointSql } from 'src/common/sql/geo-distance.sql';

/**
 * Why a need a business was once told about is no longer actionable for it.
 *
 * Machine-readable on purpose: the copy below deliberately merges two of these into
 * one sentence, but the report, the client and any future screen still need to know
 * which one actually happened.
 */
export enum NeedUnavailableReason {
  /** Past `expiresAt`, or already swept into `EXPIRED` by the expiration cron. */
  EXPIRED = 'EXPIRED',
  /** Outside the business's service area — almost always because it shrank its radius. */
  OUT_OF_SERVICE_AREA = 'OUT_OF_SERVICE_AREA',
  /**
   * Not in the business's categories, and no longer matched to it through a related service —
   * almost always because the business removed or renamed the service it matched on.
   */
  SERVICE_MISMATCH = 'SERVICE_MISMATCH',
  /**
   * The same mismatch, but the business changed its categories after the need was posted — so
   * the category change is what took the need away, not a service.
   */
  CATEGORY_MISMATCH = 'CATEGORY_MISMATCH',
  /** Taken, finished or called off: alive, but not taking offers. */
  CLOSED = 'CLOSED',
  /** The row is gone entirely. */
  GONE = 'GONE',
}

/**
 * One sentence for expiry and for service area together, even though the backend knows
 * exactly which it is.
 *
 * Deliberate: a business that shrank its radius this morning sees yesterday's pushes go
 * quiet, and "outside your service area" alone would read as the radius eating needs that
 * had simply run out of time. Naming both possibilities is what makes the row honest.
 * The precise cause still travels next to it in `reason`.
 */
export const NEED_OUT_OF_REACH_MESSAGE =
  'This need is no longer available to you — it has either expired or falls outside your current service area.';

export const NEED_UNAVAILABLE_MESSAGES: Record<NeedUnavailableReason, string> = {
  [NeedUnavailableReason.EXPIRED]: NEED_OUT_OF_REACH_MESSAGE,
  [NeedUnavailableReason.OUT_OF_SERVICE_AREA]: NEED_OUT_OF_REACH_MESSAGE,
  [NeedUnavailableReason.SERVICE_MISMATCH]:
    'This need no longer matches the services your business offers.',
  [NeedUnavailableReason.CATEGORY_MISMATCH]: 'This need no longer matches your business category.',
  [NeedUnavailableReason.CLOSED]: 'This need is closed and is no longer taking offers.',
  [NeedUnavailableReason.GONE]: 'This need is no longer available.',
};

export interface NeedAvailability {
  isAvailable: boolean;
  reason: NeedUnavailableReason | null;
  message: string | null;
}

export const NEED_AVAILABLE: NeedAvailability = {
  isAvailable: true,
  reason: null,
  message: null,
};

export function needUnavailable(reason: NeedUnavailableReason): NeedAvailability {
  return { isAvailable: false, reason, message: NEED_UNAVAILABLE_MESSAGES[reason] };
}

/**
 * Everything about the looking business the verdict depends on. Callers already read the
 * business row for their own reasons, so this is passed in rather than re-fetched.
 */
export interface BusinessServiceArea {
  /** Needs of its categories are always the business's to answer; others need a match row. */
  id: string;
  /** Needs posted before this moment that no longer match it read as CATEGORY_MISMATCH. */
  categoriesChangedAt: Date | null;
  serviceAreaType: ServiceAreaType;
  serviceRadiusKm: number;
  lat: number | null;
  lng: number | null;
}

export interface NeedAvailabilityForBusiness {
  availability: NeedAvailability;
  /**
   * Whether this business has any prior tie to the need: it was pushed about it, it opened
   * it, or it offered on it. A need it can no longer act on stays *visible* on a claim —
   * that is the difference between "this opportunity has passed" and a bare 404 on a
   * notification the business is holding in its hand.
   */
  hasClaim: boolean;
}

/** Anything that can run the raw query below: the client itself or a transaction. */
type RawQueryClient =
  | Pick<PrismaService, '$queryRaw'>
  | Pick<Prisma.TransactionClient, '$queryRaw'>;

/** The need row inside the query below, as a geo point. */
const NEED_POINT: GeoPointSql = { lat: Prisma.raw('n.lat'), lng: Prisma.raw('n.lng') };

interface NeedAvailabilityRow {
  id: string;
  status: NeedStatus;
  expiresAt: Date | null;
  createdAt: Date;
  withinServiceArea: boolean;
  offersService: boolean;
  hasOffer: boolean;
  wasNotified: boolean;
  wasViewed: boolean;
}

export function toBusinessServiceArea(business: {
  id: string;
  categoriesChangedAt: Date | null;
  serviceAreaType: ServiceAreaType;
  serviceRadiusKm: number;
  location: { lat: number; lng: number } | null;
}): BusinessServiceArea {
  return {
    id: business.id,
    categoriesChangedAt: business.categoriesChangedAt,
    serviceAreaType: business.serviceAreaType,
    serviceRadiusKm: business.serviceRadiusKm,
    lat: business.location?.lat ?? null,
    lng: business.location?.lng ?? null,
  };
}

/**
 * Re-checks, right now, whether each need is still something this business can act on.
 *
 * The single gate for acting on a need: the notification list and the need screen show its
 * verdict, and `createOffer` refuses an offer it would call unavailable.
 *
 * The point of doing this on read rather than on write: a business that changes its radius
 * touches one row, not the notification history of every need it was ever told about. Nothing
 * is deleted, nothing is backfilled, and the same pass covers every reason a need goes out of
 * reach — expiry, closure, a shrunken radius — instead of one job per reason.
 *
 * Shares `withinServiceAreaSql` with the marketplace feed, the push dispatch and the admin
 * report, so a notification can never say "still yours" about a need the feed has dropped.
 *
 * Needs that no longer exist are simply absent from the map; callers decide what that means.
 */
export async function resolveNeedAvailability(
  prisma: RawQueryClient,
  business: BusinessServiceArea,
  needIds: string[],
  now: Date = new Date(),
): Promise<Map<string, NeedAvailabilityForBusiness>> {
  const result = new Map<string, NeedAvailabilityForBusiness>();

  if (needIds.length === 0) {
    return result;
  }

  const unique = [...new Set(needIds)];

  // A REMOTE business serves needs anywhere, so distance is not consulted at all.
  //
  // Neither is it for a business with no location: there is no point to measure from, so it has
  // no service area for a need to fall outside of. Skipping the test rather than failing it is
  // what keeps this from inventing a verdict — such a business is already stopped one step
  // earlier, by the "Business location is not set" the marketplace feed answers with, and
  // telling it a need is "outside your service area" would send it to fix the wrong setting.
  let withinServiceAreaExpr: Prisma.Sql;
  if (
    business.serviceAreaType === ServiceAreaType.REMOTE ||
    business.lat === null ||
    business.lng === null
  ) {
    withinServiceAreaExpr = Prisma.raw('TRUE');
  } else {
    withinServiceAreaExpr = withinServiceAreaSql(
      { lat: Prisma.sql`${business.lat}`, lng: Prisma.sql`${business.lng}` },
      NEED_POINT,
      {
        type: Prisma.sql`${business.serviceAreaType}`,
        radiusKm: Prisma.sql`${business.serviceRadiusKm}`,
      },
    );
  }

  const rows = await prisma.$queryRaw<NeedAvailabilityRow[]>`
    SELECT
      n.id,
      n.status::text AS status,
      n."expiresAt",
      n."createdAt",
      COALESCE(${withinServiceAreaExpr}, FALSE) AS "withinServiceArea",
      -- The same two ways the marketplace feed lets a need in: one of the business's categories
      -- (the need's own, or a subcategory of a section-level need), or a match row written by
      -- need matching (a related service).
      (
        ${buildCategoryMatchSql(Prisma.raw('n."categoryId"'), Prisma.sql`${business.id}`)}
        OR EXISTS (
          SELECT 1 FROM need_business_matches m
           WHERE m."needId" = n.id AND m."businessId" = ${business.id}
        )
      ) AS "offersService",
      EXISTS (
        SELECT 1 FROM offers o
         WHERE o."needId" = n.id AND o."businessId" = ${business.id}
      ) AS "hasOffer",
      EXISTS (
        SELECT 1 FROM need_notification_deliveries d
         WHERE d."needId" = n.id AND d."businessId" = ${business.id}
      ) AS "wasNotified",
      EXISTS (
        SELECT 1 FROM need_views v
         WHERE v."needId" = n.id AND v."businessId" = ${business.id}
      ) AS "wasViewed"
      FROM needs n
     WHERE n.id IN (${Prisma.join(unique)})
  `;

  for (const row of rows) {
    result.set(row.id, {
      availability: classify(row, business, now),
      hasClaim: row.hasOffer || row.wasNotified || row.wasViewed,
    });
  }

  return result;
}

/**
 * Expiry is checked before status: the expiration cron runs every 5 minutes, so a need can be
 * past `expiresAt` while still sitting in `OPEN`, and the business should be told it ran out of
 * time rather than handed a stale "open" row.
 *
 * An existing offer overrides the service area and the service match, never the clock: a
 * business that already bid keeps seeing the need it bid on even after shrinking its radius or
 * dropping the service it matched on, because its offer is still live and the customer may
 * still pick it.
 */
function classify(
  row: NeedAvailabilityRow,
  business: BusinessServiceArea,
  now: Date,
): NeedAvailability {
  if (row.status === NeedStatus.EXPIRED || (row.expiresAt !== null && row.expiresAt <= now)) {
    return needUnavailable(NeedUnavailableReason.EXPIRED);
  }

  if (!NEED_ACTIVE_STATUSES.includes(row.status)) {
    return needUnavailable(NeedUnavailableReason.CLOSED);
  }

  if (!row.withinServiceArea && !row.hasOffer) {
    return needUnavailable(NeedUnavailableReason.OUT_OF_SERVICE_AREA);
  }

  if (!row.offersService && !row.hasOffer) {
    // A category change after the need was posted is what took it away. Otherwise it was
    // outside the business's categories all along and reached it only through a related
    // service, which has since gone.
    const categoriesChangedSince =
      business.categoriesChangedAt !== null && business.categoriesChangedAt > row.createdAt;

    return needUnavailable(
      categoriesChangedSince
        ? NeedUnavailableReason.CATEGORY_MISMATCH
        : NeedUnavailableReason.SERVICE_MISMATCH,
    );
  }

  return NEED_AVAILABLE;
}
