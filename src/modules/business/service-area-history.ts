// src/modules/business/service-area-history.ts

import { Prisma, ServiceAreaType } from '@prisma/client';

/** Either the PrismaService itself or a transaction client — both write the same table. */
export type ServiceAreaHistoryClient = Pick<Prisma.TransactionClient, 'businessServiceAreaHistory'>;

export interface ServiceAreaSnapshot {
  businessId: string;
  serviceAreaType: ServiceAreaType;
  serviceRadiusKm: number;
  lat: number | null;
  lng: number | null;
  /**
   * When the snapshot took effect. Defaults to now; onboarding passes the business's own
   * `createdAt` so that the first row covers the business from the moment it existed, leaving
   * no gap the report would have to fall back out of.
   */
  validFrom?: Date;
}

/**
 * Appends the business's service area as it stands *after* the change being written.
 *
 * Always the whole area, never just the field that moved: the report reads the radius and the
 * point back together, so a row carrying a new radius and no point would tell it the business
 * had relocated to nowhere. A caller changing one half passes the current other half.
 *
 * Append-only — rows are never updated or deleted, so history cannot be rewritten by the same
 * profile edit that made it wrong.
 */
export async function appendServiceAreaSnapshot(
  client: ServiceAreaHistoryClient,
  snapshot: ServiceAreaSnapshot,
): Promise<void> {
  await client.businessServiceAreaHistory.create({
    data: {
      businessId: snapshot.businessId,
      serviceAreaType: snapshot.serviceAreaType,
      serviceRadiusKm: snapshot.serviceRadiusKm,
      lat: snapshot.lat,
      lng: snapshot.lng,
      validFrom: snapshot.validFrom ?? new Date(),
    },
  });
}
