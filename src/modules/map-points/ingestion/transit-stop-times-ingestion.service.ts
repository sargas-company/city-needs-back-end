import { Injectable, Logger } from '@nestjs/common';
import { MapPointType } from '@prisma/client';

import { ArcGisTransitClient } from './arcgis-transit.client';
import { ArcGisFeature } from './arcgis.client';
import { PrismaService } from '../../../prisma/prisma.service';

interface NormalizedStopTime {
  stopExternalId: string;
  tripId: string;
  arrivalTime: string;
  stopSequence: number;
}

const INSERT_BATCH_SIZE = 1000;

@Injectable()
export class TransitStopTimesIngestionService {
  private readonly logger = new Logger(TransitStopTimesIngestionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly arcGisTransitClient: ArcGisTransitClient,
  ) {}

  async syncStopTimes(
    prefetchedTrips?: ArcGisFeature[],
    prefetchedStopTimes?: ArcGisFeature[],
  ): Promise<void> {
    this.logger.log('Starting transit stop times sync...');

    // Step 1 — Fetch from ArcGIS
    let features: ArcGisFeature[];

    try {
      features = prefetchedStopTimes ?? (await this.arcGisTransitClient.fetchAllStopTimes());
    } catch (error) {
      this.logger.error(
        `Failed to fetch stop times from ArcGIS: ${(error as Error).message}`,
        (error as Error).stack,
      );
      return;
    }

    // Step 2 — Normalize
    const normalized = this.normalizeFeatures(features);
    this.logger.log(
      `Normalized ${normalized.length} valid stop times from ${features.length} features`,
    );

    if (normalized.length === 0) {
      this.logger.warn('No valid stop times received — skipping sync');
      return;
    }

    // Step 3 — Map stopExternalId → MapPoint.id
    const stops = await this.prisma.mapPoint.findMany({
      where: { type: MapPointType.BUS_STOP, isActive: true },
      select: { id: true, externalId: true },
    });

    const stopMap = new Map<string, string>();
    for (const stop of stops) {
      stopMap.set(stop.externalId, stop.id);
    }

    this.logger.log(`Loaded ${stopMap.size} bus stop mappings`);

    // Step 3b — Build tripId → routeId + serviceId mappings from trips
    let tripToRouteId: Map<string, string>;
    let tripToServiceId: Map<string, string>;

    try {
      const tripFeatures = prefetchedTrips ?? (await this.arcGisTransitClient.fetchAllTrips());
      const routes = await this.prisma.transitRoute.findMany({
        select: { id: true, externalId: true },
      });

      const routeExtMap = new Map<number, string>();
      for (const r of routes) {
        routeExtMap.set(r.externalId, r.id);
      }

      tripToRouteId = new Map<string, string>();
      tripToServiceId = new Map<string, string>();

      for (const f of tripFeatures) {
        const a = f.attributes;
        const tripId = String(a.trip_id ?? a.TRIP_ID ?? '');
        const routeExtId = Number(a.route_id ?? a.ROUTE_ID);
        const serviceId = String(a.service_id ?? a.SERVICE_ID ?? '');
        if (!tripId) continue;

        if (routeExtId) {
          const routeId = routeExtMap.get(routeExtId);
          if (routeId) {
            tripToRouteId.set(tripId, routeId);
          }
        }

        if (serviceId) {
          tripToServiceId.set(tripId, serviceId);
        }
      }

      this.logger.log(
        `Built ${tripToRouteId.size} trip→route, ${tripToServiceId.size} trip→service mappings`,
      );
    } catch (error) {
      this.logger.error(
        `Failed to build trip mappings: ${(error as Error).message}`,
        (error as Error).stack,
      );
      return;
    }

    // Step 4 — Prepare data
    const records: {
      stopId: string;
      tripId: string;
      routeId: string | null;
      serviceId: string | null;
      arrivalTime: string;
      stopSequence: number;
    }[] = [];

    for (const st of normalized) {
      const stopId = stopMap.get(st.stopExternalId);
      if (!stopId) continue;

      records.push({
        stopId,
        tripId: st.tripId,
        routeId: tripToRouteId.get(st.tripId) ?? null,
        serviceId: tripToServiceId.get(st.tripId) ?? null,
        arrivalTime: st.arrivalTime,
        stopSequence: st.stopSequence,
      });
    }

    this.logger.log(
      `Mapped ${records.length} stop times to existing stops (${normalized.length - records.length} skipped)`,
    );

    if (records.length === 0) {
      this.logger.warn('No stop times could be mapped — skipping insert');
      return;
    }

    if (records.length < 1000) {
      this.logger.error(`Too few stop times (${records.length}) — aborting to prevent data loss`);
      return;
    }

    // Step 5 — Atomic delete + insert
    try {
      await this.prisma.$transaction(
        async (tx) => {
          await tx.transitStopTime.deleteMany();

          for (let i = 0; i < records.length; i += INSERT_BATCH_SIZE) {
            const batch = records.slice(i, i + INSERT_BATCH_SIZE);

            await tx.transitStopTime.createMany({
              data: batch,
              skipDuplicates: true,
            });

            this.logger.debug(
              `Inserted batch ${Math.floor(i / INSERT_BATCH_SIZE) + 1}/${Math.ceil(records.length / INSERT_BATCH_SIZE)}`,
            );
          }
        },
        { timeout: 120_000 },
      );

      this.logger.log(`Sync complete: ${records.length} stop times inserted`);
    } catch (error) {
      this.logger.error(
        `Failed to insert stop times: ${(error as Error).message}`,
        (error as Error).stack,
      );
    }
  }

  private normalizeFeatures(features: ArcGisFeature[]): NormalizedStopTime[] {
    return features
      .map((f) => {
        const a = f.attributes;
        const stopExternalId = String(a.stop_id ?? a.STOP_ID ?? '');
        const tripId = String(a.trip_id ?? a.TRIP_ID ?? '');
        const arrivalTime = String(a.arrival_time ?? a.ARRIVAL_TIME ?? '');
        const stopSequence = Number(a.stop_sequence ?? a.STOP_SEQUENCE);

        if (!stopExternalId || !tripId || !arrivalTime) {
          return null;
        }

        if (!/^\d{2}:\d{2}:\d{2}$/.test(arrivalTime)) {
          return null;
        }

        if (!isFinite(stopSequence) || stopSequence <= 0) {
          return null;
        }

        return { stopExternalId, tripId, arrivalTime, stopSequence };
      })
      .filter((r): r is NormalizedStopTime => r !== null);
  }
}
