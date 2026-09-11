// src/common/sql/geo-distance.sql.ts

import { Prisma } from '@prisma/client';

/**
 * One geo point inside a raw query: either bound parameters (`Prisma.sql`${lat}``)
 * or column references (`Prisma.raw('n.lat')`).
 */
export interface GeoPointSql {
  lat: Prisma.Sql;
  lng: Prisma.Sql;
}

/**
 * Great-circle distance between two points, in kilometres.
 *
 * `LEAST`/`GREATEST` clamp the cosine to [-1, 1]: floating point can push it a
 * hair outside the domain for coincident points, and `acos` errors out there.
 *
 * Single source of truth for the three places that match needs to businesses —
 * the business marketplace, the nearby-need push dispatch and the admin activity
 * report. They have to agree, otherwise the report contradicts what the business
 * actually sees.
 */
export function distanceKmSql(from: GeoPointSql, to: GeoPointSql): Prisma.Sql {
  return Prisma.sql`(
    6371 * acos(
      LEAST(1.0, GREATEST(-1.0,
        cos(radians(${from.lat})) * cos(radians(${to.lat})) * cos(radians(${to.lng}) - radians(${from.lng}))
        + sin(radians(${from.lat})) * sin(radians(${to.lat}))
      ))
    )
  )`;
}

/**
 * Predicate: point `to` falls inside the service area of the business at `from`.
 *
 * `type`/`radiusKm` are SQL fragments, so the same predicate serves both shapes:
 * bound parameters when the business is already known, or column references
 * (`Prisma.raw('b."serviceRadiusKm"')`) when fanning out across businesses.
 *
 * A `REMOTE` business is matched regardless of distance — its service is
 * delivered online, so its own point carries no meaning.
 */
export function withinServiceAreaSql(
  from: GeoPointSql,
  to: GeoPointSql,
  area: { type: Prisma.Sql; radiusKm: Prisma.Sql },
): Prisma.Sql {
  return Prisma.sql`(
    ${area.type} = 'REMOTE'
    OR ${distanceKmSql(from, to)} <= ${area.radiusKm}
  )`;
}

/**
 * Coarse distance ranking key: `0` for the nearest bucket, one step per threshold,
 * `thresholdsKm.length` for everything beyond the last one.
 *
 * Buckets instead of raw distance so that distance orders results without deciding
 * them on its own: inside a bucket the next sort key (price) still wins, so a business
 * 200 m closer never outranks a cheaper neighbour, while one several hundred km away
 * never outranks a local one.
 *
 * A missing point lands in the last bucket: `LEAST`/`GREATEST` ignore NULL, so the
 * distance clamps to the antipode instead of going NULL. A business without a location
 * sinks to the bottom rather than dropping out — which is what ranking wants, but it
 * makes the raw distance meaningless, so don't report it without checking for a point.
 */
export function distanceBucketSql(
  from: GeoPointSql,
  to: GeoPointSql,
  thresholdsKm: readonly number[],
): Prisma.Sql {
  const distance = distanceKmSql(from, to);

  const branches = thresholdsKm.map(
    (km, index) => Prisma.sql`WHEN ${distance} <= ${km} THEN ${Prisma.raw(String(index))}`,
  );

  return Prisma.sql`(CASE ${Prisma.join(branches, ' ')} ELSE ${Prisma.raw(String(thresholdsKm.length))} END)`;
}
