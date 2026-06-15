import * as polyline from '@mapbox/polyline';
import { Injectable, Logger } from '@nestjs/common';

import { ArcGisShapesClient } from './arcgis-shapes.client';
import { ArcGisTransitClient } from './arcgis-transit.client';
import { ArcGisFeature } from './arcgis.client';
import { PrismaService } from '../../../prisma/prisma.service';

interface ShapePoint {
  lat: number;
  lng: number;
  sequence: number;
}

const INSERT_BATCH_SIZE = 500;
const MIN_RECORDS = 20;

@Injectable()
export class TransitRouteShapesIngestionService {
  private readonly logger = new Logger(TransitRouteShapesIngestionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly arcGisTransitClient: ArcGisTransitClient,
    private readonly arcGisShapesClient: ArcGisShapesClient,
  ) {}

  async syncRouteShapes(): Promise<void> {
    this.logger.log('Starting transit route shapes sync...');

    // Step 1 — Load trips → build routeId → Set<shapeId>
    let tripFeatures: ArcGisFeature[];

    try {
      tripFeatures = await this.arcGisTransitClient.fetchAllTripsWithShapes();
    } catch (error) {
      this.logger.error(
        `Failed to fetch trips: ${(error as Error).message}`,
        (error as Error).stack,
      );
      return;
    }

    const routeToShapes = this.buildRouteToShapesMap(tripFeatures);
    this.logger.log(`Loaded ${routeToShapes.size} routes with shapes from trips`);

    if (routeToShapes.size === 0) {
      this.logger.warn('No route-shape mappings found — skipping sync');
      return;
    }

    // Step 2 — Load all shape points
    let shapeFeatures: ArcGisFeature[];

    try {
      shapeFeatures = await this.arcGisShapesClient.fetchAllShapes();
    } catch (error) {
      this.logger.error(
        `Failed to fetch shapes: ${(error as Error).message}`,
        (error as Error).stack,
      );
      return;
    }

    this.logger.log(`Loaded ${shapeFeatures.length} shape points`);

    // Step 3 — Group points by shapeId, sort by sequence, encode to polyline
    const shapePolylines = this.buildShapePolylines(shapeFeatures);
    this.logger.log(
      `Built ${shapePolylines.size} polylines from ${shapeFeatures.length} shape points`,
    );

    // Step 4 — Resolve route DB IDs and save
    try {
      await this.saveRouteShapes(routeToShapes, shapePolylines);
    } catch (error) {
      this.logger.error(
        `Failed to save route shapes: ${(error as Error).message}`,
        (error as Error).stack,
      );
    }
  }

  private buildRouteToShapesMap(features: ArcGisFeature[]): Map<string, Set<string>> {
    const map = new Map<string, Set<string>>();

    for (const f of features) {
      const a = f.attributes;
      const routeId = String(a.route_id ?? a.ROUTE_ID ?? '');
      const shapeId = String(a.shape_id ?? a.SHAPE_ID ?? '');

      if (!routeId || !shapeId) continue;

      let shapes = map.get(routeId);
      if (!shapes) {
        shapes = new Set<string>();
        map.set(routeId, shapes);
      }
      shapes.add(shapeId);
    }

    return map;
  }

  private buildShapePolylines(features: ArcGisFeature[]): Map<string, string> {
    // Group points by shapeId
    const shapePoints = new Map<string, ShapePoint[]>();

    for (const f of features) {
      const a = f.attributes;
      const shapeId = String(a.shape_id ?? a.SHAPE_ID ?? '');
      const lat = Number(a.shape_pt_lat ?? a.SHAPE_PT_LAT);
      const lng = Number(a.shape_pt_lon ?? a.SHAPE_PT_LON);
      const sequence = Number(a.shape_pt_sequence ?? a.SHAPE_PT_SEQUENCE);

      if (!shapeId || !isFinite(lat) || !isFinite(lng) || !isFinite(sequence)) continue;

      let points = shapePoints.get(shapeId);
      if (!points) {
        points = [];
        shapePoints.set(shapeId, points);
      }
      points.push({ lat, lng, sequence });
    }

    // Sort by sequence and encode to polyline
    const polylines = new Map<string, string>();

    for (const [shapeId, points] of shapePoints) {
      if (points.length < 2) continue;

      points.sort((a, b) => a.sequence - b.sequence);

      const coords: [number, number][] = points.map((p) => [p.lat, p.lng]);
      const encoded = polyline.encode(coords);

      polylines.set(shapeId, encoded);
    }

    return polylines;
  }

  private async saveRouteShapes(
    routeToShapes: Map<string, Set<string>>,
    shapePolylines: Map<string, string>,
  ): Promise<void> {
    // Resolve TransitRoute DB IDs
    const routes = await this.prisma.transitRoute.findMany({
      select: { id: true, externalId: true, shortName: true },
    });

    // The same physical route (e.g. "8") is split across multiple external IDs
    // by the GTFS feed, and only one variant carries shape-bearing trips while a
    // different variant may be the active one. Fan shapes out to every route row
    // sharing the shortName so geometry reaches whichever variant the API serves.
    const externalToShortName = new Map(routes.map((r) => [String(r.externalId), r.shortName]));
    const shortNameToRouteIds = new Map<string, string[]>();
    for (const r of routes) {
      const ids = shortNameToRouteIds.get(r.shortName) ?? [];
      ids.push(r.id);
      shortNameToRouteIds.set(r.shortName, ids);
    }

    // Build insert data, deduping (routeId, shapeId) pairs since multiple
    // external IDs of the same shortName can reference the same shape.
    const data: { routeId: string; shapeId: number; polyline: string }[] = [];
    const seen = new Set<string>();

    for (const [routeExternalId, shapeIds] of routeToShapes) {
      const shortName = externalToShortName.get(routeExternalId);
      if (!shortName) continue;

      const targetRouteIds = shortNameToRouteIds.get(shortName);
      if (!targetRouteIds) continue;

      for (const shapeId of shapeIds) {
        const encoded = shapePolylines.get(shapeId);
        if (!encoded) continue;

        const parsedShapeId = Number(shapeId);
        if (!parsedShapeId) continue;

        for (const routeDbId of targetRouteIds) {
          const key = `${routeDbId}:${parsedShapeId}`;
          if (seen.has(key)) continue;
          seen.add(key);

          data.push({
            routeId: routeDbId,
            shapeId: parsedShapeId,
            polyline: encoded,
          });
        }
      }
    }

    this.logger.log(`Built ${data.length} route-shape records from ${routeToShapes.size} routes`);

    if (data.length < MIN_RECORDS) {
      this.logger.error(`Too few route-shape records (${data.length}) — aborting`);
      return;
    }

    // Atomic delete + insert
    await this.prisma.$transaction(async (tx) => {
      await tx.transitRouteShape.deleteMany();

      for (let i = 0; i < data.length; i += INSERT_BATCH_SIZE) {
        const batch = data.slice(i, i + INSERT_BATCH_SIZE);

        await tx.transitRouteShape.createMany({
          data: batch,
          skipDuplicates: true,
        });
      }
    });

    this.logger.log(`Saved ${data.length} route shapes`);
  }
}
