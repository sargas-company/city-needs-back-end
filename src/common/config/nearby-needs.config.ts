// src/common/config/nearby-needs.config.ts

export const DEFAULT_NEARBY_NEED_RADIUS_KM = 20;

/**
 * Radius, in kilometres, within which a need is considered "nearby" for a
 * business.
 *
 * No longer read on the matching path: each business now carries its own
 * `serviceAreaType`/`serviceRadiusKm`, and `withinServiceAreaSql` reads those.
 * Kept as the value this platform shipped with, which is what the column
 * defaults to and what seeds should use.
 *
 * Read lazily rather than captured in a module-level constant: `.env` is loaded
 * by `ConfigModule.forRoot()` during bootstrap, which happens after this module
 * is imported.
 */
export function getNearbyNeedRadiusKm(): number {
  const parsed = Number(process.env.NEARBY_NEED_RADIUS_KM);

  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_NEARBY_NEED_RADIUS_KM;
}
