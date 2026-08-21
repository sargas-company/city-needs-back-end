// src/common/sql/geo-distance.sql.ts

import { Prisma } from '@prisma/client';

import { getNearbyNeedRadiusKm } from '../config/nearby-needs.config';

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

/** Predicate: `to` lies within the nearby-need radius of `from`. */
export function withinNearbyRadiusSql(from: GeoPointSql, to: GeoPointSql): Prisma.Sql {
  return Prisma.sql`${distanceKmSql(from, to)} <= ${getNearbyNeedRadiusKm()}`;
}
