import { randomUUID } from 'node:crypto';

import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { MapPointType, Prisma } from '@prisma/client';

import { ArcGisTransitClient } from './arcgis-transit.client';
import { ArcGisClient, ArcGisFeature } from './arcgis.client';
import { TransitCalendarIngestionService } from './transit-calendar-ingestion.service';
import { TransitRouteShapesIngestionService } from './transit-route-shapes-ingestion.service';
import { TransitRoutesIngestionService } from './transit-routes-ingestion.service';
import { TransitStopRoutesIngestionService } from './transit-stop-routes-ingestion.service';
import { TransitStopTimesIngestionService } from './transit-stop-times-ingestion.service';
import { PrismaService } from '../../../prisma/prisma.service';

interface NormalizedPoint {
  externalId: string;
  name: string;
  lat: number;
  lng: number;
  metadata: Record<string, any> | null;
}

const UPSERT_BATCH_SIZE = 100;

@Injectable()
export class IngestionService {
  private readonly logger = new Logger(IngestionService.name);
  private syncing = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly arcGisClient: ArcGisClient,
    private readonly arcGisTransitClient: ArcGisTransitClient,
    private readonly transitRoutesIngestion: TransitRoutesIngestionService,
    private readonly transitStopRoutesIngestion: TransitStopRoutesIngestionService,
    private readonly transitCalendarIngestion: TransitCalendarIngestionService,
    private readonly transitRouteShapesIngestion: TransitRouteShapesIngestionService,
    private readonly transitStopTimesIngestion: TransitStopTimesIngestionService,
  ) {}

  @Cron('0 3 * * *', { timeZone: 'America/Regina' })
  async cronSyncAll(): Promise<void> {
    if (this.syncing) {
      this.logger.warn('Sync already in progress — skipping cron run');
      return;
    }

    this.syncing = true;

    try {
      await this.syncAll();
    } finally {
      this.syncing = false;
    }
  }

  async syncAll(): Promise<void> {
    // Pre-fetch shared datasets (trips used 3x, stopTimes 2x)
    // If fetch fails, services will load their own data
    const [trips, stopTimes] = await Promise.all([
      this.arcGisTransitClient.fetchAllTrips().catch((e) => {
        this.logger.warn(`Pre-fetch trips failed, services will retry: ${(e as Error).message}`);
        return undefined;
      }),
      this.arcGisTransitClient.fetchAllStopTimes().catch((e) => {
        this.logger.warn(
          `Pre-fetch stopTimes failed, services will retry: ${(e as Error).message}`,
        );
        return undefined;
      }),
    ]);

    if (trips && stopTimes) {
      this.logger.log(
        `Pre-fetched shared datasets: ${trips.length} trips, ${stopTimes.length} stopTimes`,
      );
    }

    await this.syncStops();
    await this.transitCalendarIngestion.syncCalendar();
    await this.transitRoutesIngestion.syncRoutes(trips);
    await this.transitStopRoutesIngestion.syncStopRoutes(trips, stopTimes);
    await this.transitRouteShapesIngestion.syncRouteShapes();
    await this.transitStopTimesIngestion.syncStopTimes(trips, stopTimes);
    this.logger.log('Full ingestion chain complete');
  }

  async syncStops(): Promise<void> {
    this.logger.log('Starting transit stops sync...');

    let features: ArcGisFeature[];

    try {
      features = await this.arcGisClient.fetchAllStops();
    } catch (error) {
      this.logger.error(
        `Failed to fetch stops from ArcGIS: ${(error as Error).message}`,
        (error as Error).stack,
      );
      return;
    }

    const points = this.normalizeFeatures(features);
    this.logger.log(`Normalized ${points.length} valid stops from ${features.length} features`);

    if (points.length === 0) {
      this.logger.warn('No valid stops received — skipping sync to prevent data loss');
      return;
    }

    try {
      await this.upsertPoints(points, MapPointType.BUS_STOP);
      this.logger.log(`Sync complete: ${points.length} bus stops synced`);
    } catch (error) {
      this.logger.error(
        `Failed to upsert stops: ${(error as Error).message}`,
        (error as Error).stack,
      );
    }
  }

  private normalizeFeatures(features: ArcGisFeature[]): NormalizedPoint[] {
    return features
      .map((f) => {
        const attrs = f.attributes;
        const lat = Number(attrs.stop_lat ?? attrs.STOP_LAT);
        const lng = Number(attrs.stop_lon ?? attrs.STOP_LON);
        const externalId = String(attrs.stop_id ?? attrs.STOP_ID ?? '');
        const name = attrs.stop_name ?? attrs.STOP_NAME ?? '';

        if (!externalId || !isFinite(lat) || !isFinite(lng)) {
          return null;
        }

        const metadata: Record<string, any> = {};
        if (attrs.wheelchair_boarding != null)
          metadata.wheelchairBoarding = attrs.wheelchair_boarding;
        if (attrs.stop_code != null) metadata.stopCode = attrs.stop_code;
        if (attrs.stop_desc != null) metadata.stopDesc = attrs.stop_desc;
        if (attrs.zone_id != null) metadata.zoneId = attrs.zone_id;
        if (attrs.location_type != null) metadata.locationType = attrs.location_type;

        return {
          externalId,
          name,
          lat,
          lng,
          metadata: Object.keys(metadata).length > 0 ? metadata : null,
        };
      })
      .filter((p): p is NormalizedPoint => p !== null);
  }

  private async upsertPoints(points: NormalizedPoint[], type: MapPointType): Promise<void> {
    const syncId = randomUUID();
    this.logger.log(`SyncId: ${syncId}`);

    await this.prisma.$transaction(
      async (tx) => {
        for (let i = 0; i < points.length; i += UPSERT_BATCH_SIZE) {
          const batch = points.slice(i, i + UPSERT_BATCH_SIZE);

          for (const point of batch) {
            const metadata = point.metadata ?? Prisma.JsonNull;

            await tx.mapPoint.upsert({
              where: {
                externalId_type: {
                  externalId: point.externalId,
                  type,
                },
              },
              create: {
                externalId: point.externalId,
                type,
                name: point.name,
                lat: point.lat,
                lng: point.lng,
                metadata,
                syncId,
                isActive: true,
              },
              update: {
                name: point.name,
                lat: point.lat,
                lng: point.lng,
                metadata,
                syncId,
                isActive: true,
              },
            });
          }

          this.logger.debug(
            `Upserted batch ${Math.floor(i / UPSERT_BATCH_SIZE) + 1}/${Math.ceil(points.length / UPSERT_BATCH_SIZE)}`,
          );
        }

        const deactivated = await tx.mapPoint.updateMany({
          where: {
            type,
            syncId: { not: syncId },
          },
          data: { isActive: false },
        });

        this.logger.log(`Deactivated ${deactivated.count} outdated ${type} points`);
      },
      { timeout: 120_000 },
    );
  }

  guardConcurrentSync(): void {
    if (this.syncing) {
      throw new ConflictException('Sync already in progress');
    }
    this.syncing = true;
  }

  releaseSyncLock(): void {
    this.syncing = false;
  }
}
