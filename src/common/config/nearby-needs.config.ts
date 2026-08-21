// src/common/config/nearby-needs.config.ts

export const DEFAULT_NEARBY_NEED_RADIUS_KM = 20;

/**
 * Radius, in kilometres, within which a need is considered "nearby" for a
 * business.
 *
 * Read lazily rather than captured in a module-level constant: `.env` is loaded
 * by `ConfigModule.forRoot()` during bootstrap, which happens after this module
 * is imported.
 */
export function getNearbyNeedRadiusKm(): number {
  const parsed = Number(process.env.NEARBY_NEED_RADIUS_KM);

  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_NEARBY_NEED_RADIUS_KM;
}
