import { Injectable, Logger } from '@nestjs/common';
import { MapPointType } from '@prisma/client';

import { ArcGisTransitClient } from './arcgis-transit.client';
import { ArcGisFeature } from './arcgis.client';
import { PrismaService } from '../../../prisma/prisma.service';

const MIN_RELATIONS_RATIO = 0.5;
const INSERT_BATCH_SIZE = 500;

@Injectable()
export class TransitStopRoutesIngestionService {
  private readonly logger = new Logger(TransitStopRoutesIngestionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly arcGisTransitClient: ArcGisTransitClient,
  ) {}

  async syncStopRoutes(
    prefetchedTrips?: ArcGisFeature[],
    prefetchedStopTimes?: ArcGisFeature[],
  ): Promise<void> {
    this.logger.log('Starting transit stop-routes aggregation...');

    // Step 1 — Load trips → build tripId→routeId map
    let tripFeatures: ArcGisFeature[];

    try {
      tripFeatures = prefetchedTrips ?? (await this.arcGisTransitClient.fetchAllTrips());
    } catch (error) {
      this.logger.error(
        `Failed to fetch trips: ${(error as Error).message}`,
        (error as Error).stack,
      );
      return;
    }

    const tripToRoute = this.buildTripToRouteMap(tripFeatures);
    this.logger.log(`Loaded ${tripToRoute.size} trips`);

    if (tripToRoute.size === 0) {
      this.logger.warn('No trips received — skipping sync');
      return;
    }

    // Step 2 — Load stopTimes → aggregate stopId→Set<routeId>
    let stopTimeFeatures: ArcGisFeature[];

    try {
      stopTimeFeatures =
        prefetchedStopTimes ?? (await this.arcGisTransitClient.fetchAllStopTimes());
    } catch (error) {
      this.logger.error(
        `Failed to fetch stopTimes: ${(error as Error).message}`,
        (error as Error).stack,
      );
      return;
    }

    const stopRouteMap = this.aggregateStopRoutes(stopTimeFeatures, tripToRoute);

    this.logger.log(
      `Aggregated ${stopRouteMap.size} stops with routes from ${stopTimeFeatures.length} stopTimes`,
    );

    // Step 3 — Resolve DB IDs and save
    try {
      await this.saveStopRoutes(stopRouteMap);
    } catch (error) {
      this.logger.error(
        `Failed to save stop-routes: ${(error as Error).message}`,
        (error as Error).stack,
      );
    }
  }

  private buildTripToRouteMap(features: ArcGisFeature[]): Map<string, string> {
    const map = new Map<string, string>();

    for (const f of features) {
      const a = f.attributes;
      const tripId = String(a.trip_id ?? a.TRIP_ID ?? '');
      const routeId = String(a.route_id ?? a.ROUTE_ID ?? '');

      if (tripId && routeId && routeId !== '0') {
        map.set(tripId, routeId);
      }
    }

    return map;
  }

  private aggregateStopRoutes(
    features: ArcGisFeature[],
    tripToRoute: Map<string, string>,
  ): Map<string, Set<string>> {
    const map = new Map<string, Set<string>>();

    for (const f of features) {
      const a = f.attributes;
      const stopId = String(a.stop_id ?? a.STOP_ID ?? '');
      const tripId = String(a.trip_id ?? a.TRIP_ID ?? '');

      if (!stopId || !tripId) continue;

      const routeId = tripToRoute.get(tripId);
      if (!routeId) continue;

      let routes = map.get(stopId);
      if (!routes) {
        routes = new Set<string>();
        map.set(stopId, routes);
      }
      routes.add(routeId);
    }

    return map;
  }

  private async saveStopRoutes(stopRouteMap: Map<string, Set<string>>): Promise<void> {
    // Resolve MapPoint IDs by externalId
    const stops = await this.prisma.mapPoint.findMany({
      where: { type: MapPointType.BUS_STOP, isActive: true },
      select: { id: true, externalId: true },
    });
    const stopExternalToId = new Map(stops.map((s) => [s.externalId, s.id]));

    // Resolve TransitRoute IDs by externalId
    const routes = await this.prisma.transitRoute.findMany({
      select: { id: true, externalId: true },
    });
    const routeExternalToId = new Map(routes.map((r) => [String(r.externalId), r.id]));

    // Build insert data
    const data: { stopId: string; routeId: string }[] = [];

    for (const [stopExternalId, routeExternalIds] of stopRouteMap) {
      const stopDbId = stopExternalToId.get(stopExternalId);
      if (!stopDbId) continue;

      for (const routeExternalId of routeExternalIds) {
        const routeDbId = routeExternalToId.get(routeExternalId);
        if (!routeDbId) continue;

        data.push({ stopId: stopDbId, routeId: routeDbId });
      }
    }

    this.logger.log(`Built ${data.length} stop-route relations`);

    const minRelations = Math.floor(stops.length * MIN_RELATIONS_RATIO);
    if (data.length < minRelations) {
      this.logger.error('Too few stop-route relations — aborting');
      return;
    }

    // Atomic delete + insert
    await this.prisma.$transaction(async (tx) => {
      await tx.transitStopRoute.deleteMany();

      for (let i = 0; i < data.length; i += INSERT_BATCH_SIZE) {
        const batch = data.slice(i, i + INSERT_BATCH_SIZE);

        await tx.transitStopRoute.createMany({
          data: batch,
          skipDuplicates: true,
        });
      }
    });

    this.logger.log(`Saved ${data.length} stop-route relations`);
  }
}
