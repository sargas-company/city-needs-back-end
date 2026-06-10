import { Injectable, Logger } from '@nestjs/common';

import { ArcGisRoutesClient } from './arcgis-routes.client';
import { ArcGisTransitClient } from './arcgis-transit.client';
import { ArcGisFeature } from './arcgis.client';
import { PrismaService } from '../../../prisma/prisma.service';
import { resolveEffectiveServiceIds } from '../transit-service.util';

interface NormalizedRoute {
  externalId: number;
  shortName: string;
  longName: string | null;
  color: string | null;
}

const UPSERT_BATCH_SIZE = 100;
// Skip stale-route cleanup unless the feed returned at least this many routes —
// an absolute floor (like the shape/stop-time guards) that lets a healthy feed
// prune accumulated duplicates while a partial feed can't nuke the table.
const MIN_FEED_ROUTES_FOR_CLEANUP = 10;

@Injectable()
export class TransitRoutesIngestionService {
  private readonly logger = new Logger(TransitRoutesIngestionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly arcGisRoutesClient: ArcGisRoutesClient,
    private readonly arcGisTransitClient: ArcGisTransitClient,
  ) {}

  async syncRoutes(prefetchedTrips?: ArcGisFeature[]): Promise<void> {
    this.logger.log('Starting transit routes sync...');

    let features: ArcGisFeature[];

    try {
      features = await this.arcGisRoutesClient.fetchAllRoutes();
    } catch (error) {
      this.logger.error(
        `Failed to fetch routes from ArcGIS: ${(error as Error).message}`,
        (error as Error).stack,
      );
      return;
    }

    const routes = this.normalizeFeatures(features);
    this.logger.log(`Normalized ${routes.length} valid routes from ${features.length} features`);

    if (routes.length === 0) {
      this.logger.warn('No valid routes received — skipping sync');
      return;
    }

    try {
      await this.upsertRoutes(routes);
      this.logger.log(`Sync complete: ${routes.length} transit routes synced`);
    } catch (error) {
      this.logger.error(
        `Failed to upsert routes: ${(error as Error).message}`,
        (error as Error).stack,
      );
      return;
    }

    try {
      await this.cleanupStaleRoutes(new Set(routes.map((r) => r.externalId)));
    } catch (error) {
      this.logger.error(
        `Failed to clean up stale routes: ${(error as Error).message}`,
        (error as Error).stack,
      );
    }

    try {
      await this.computeRouteActivity(prefetchedTrips);
    } catch (error) {
      this.logger.error(
        `Failed to compute route activity: ${(error as Error).message}`,
        (error as Error).stack,
      );
    }
  }

  /**
   * Removes routes that are no longer in the current feed. The feed re-issues a
   * route under a new externalId each season, so without cleanup the table keeps
   * accumulating dead duplicates. Cascade drops their shapes/stop-routes/stop-times.
   * Skipped when the feed looks partial, to avoid wiping good data.
   * TODO(multi-city): scope deletion to the city being synced.
   */
  private async cleanupStaleRoutes(feedExternalIds: Set<number>): Promise<void> {
    if (feedExternalIds.size < MIN_FEED_ROUTES_FOR_CLEANUP) {
      this.logger.warn(
        `Skipping route cleanup: feed returned only ${feedExternalIds.size} routes (looks partial)`,
      );
      return;
    }

    const { count } = await this.prisma.transitRoute.deleteMany({
      where: { externalId: { notIn: [...feedExternalIds] } },
    });

    this.logger.log(`Cleaned up ${count} stale routes not present in current feed`);
  }

  private async computeRouteActivity(prefetchedTrips?: ArcGisFeature[]): Promise<void> {
    this.logger.log('Computing route activity...');

    // Step 1 — Load trips
    const tripFeatures = prefetchedTrips ?? (await this.arcGisTransitClient.fetchAllTrips());

    // Step 2 — Build route → serviceIds map
    const routeToServices = new Map<string, Set<string>>();

    for (const f of tripFeatures) {
      const a = f.attributes;
      const routeId = String(a.route_id ?? a.ROUTE_ID ?? '');
      const serviceId = String(a.service_id ?? a.SERVICE_ID ?? '');

      if (!routeId || !serviceId) continue;

      let services = routeToServices.get(routeId);
      if (!services) {
        services = new Set<string>();
        routeToServices.set(routeId, services);
      }
      services.add(serviceId);
    }

    // Step 3 — Load calendar from DB
    // TODO(multi-city): filter calendars by city once transit tables carry it.
    const calendarRecords = await this.prisma.transitCalendar.findMany();

    this.logger.log(
      `Loaded ${routeToServices.size} route-service mappings, ${calendarRecords.length} calendar records`,
    );

    // Step 4 — Determine today in America/Regina
    const now = new Date();
    const todayInt = Number(this.getDateStr(now));
    const dayOfWeek = this.getDayOfWeek(now);

    // Resolve effective services (active today, or nearest period if the schedule
    // hasn't started yet) so route activity stays consistent with arrivals.
    const { serviceIds, mode } = resolveEffectiveServiceIds(calendarRecords, todayInt, dayOfWeek);
    const effectiveServiceIds = new Set(serviceIds);
    this.logger.log(`Effective services: ${effectiveServiceIds.size} (mode=${mode})`);

    // Step 5 — Resolve DB routes and compute isActive
    const dbRoutes = await this.prisma.transitRoute.findMany({
      select: { id: true, externalId: true },
    });

    const activeIds: string[] = [];
    const inactiveIds: string[] = [];

    for (const route of dbRoutes) {
      const serviceIds = routeToServices.get(String(route.externalId));

      const active = serviceIds
        ? [...serviceIds].some((serviceId) => effectiveServiceIds.has(serviceId))
        : false;

      if (active) {
        activeIds.push(route.id);
      } else {
        inactiveIds.push(route.id);
      }
    }

    // Step 6 — Batch update
    if (activeIds.length > 0) {
      await this.prisma.transitRoute.updateMany({
        where: { id: { in: activeIds } },
        data: { isActive: true },
      });
    }

    if (inactiveIds.length > 0) {
      await this.prisma.transitRoute.updateMany({
        where: { id: { in: inactiveIds } },
        data: { isActive: false },
      });
    }

    this.logger.log(
      `Route activity computed: ${activeIds.length} active, ${inactiveIds.length} inactive, ${dbRoutes.length} total`,
    );
  }

  private getDateStr(now: Date): string {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Regina',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });

    const parts = formatter.formatToParts(now);
    const year = parts.find((p) => p.type === 'year')?.value ?? '0000';
    const month = parts.find((p) => p.type === 'month')?.value ?? '00';
    const day = parts.find((p) => p.type === 'day')?.value ?? '00';

    return `${year}${month}${day}`;
  }

  private getDayOfWeek(now: Date): number {
    const weekday = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Regina',
      weekday: 'short',
    }).format(now);

    const map: Record<string, number> = {
      Sun: 0,
      Mon: 1,
      Tue: 2,
      Wed: 3,
      Thu: 4,
      Fri: 5,
      Sat: 6,
    };

    return map[weekday] ?? 0;
  }

  private normalizeFeatures(features: ArcGisFeature[]): NormalizedRoute[] {
    return features
      .map((f) => {
        const r = f.attributes;
        const externalId = Number(r.route_id ?? r.ROUTE_ID);
        const shortName = String(r.route_short_name ?? r.ROUTE_SHORT_NAME ?? '');

        if (!externalId || !shortName) {
          return null;
        }

        const rawLongName = r.route_long_name ?? r.ROUTE_LONG_NAME;
        const longName = rawLongName ? String(rawLongName) : null;
        const rawColor = r.route_color ?? r.ROUTE_COLOR;
        const color = rawColor ? (rawColor.startsWith('#') ? rawColor : `#${rawColor}`) : null;

        return { externalId, shortName, longName, color };
      })
      .filter((r): r is NormalizedRoute => r !== null);
  }

  private async upsertRoutes(routes: NormalizedRoute[]): Promise<void> {
    for (let i = 0; i < routes.length; i += UPSERT_BATCH_SIZE) {
      const batch = routes.slice(i, i + UPSERT_BATCH_SIZE);

      await Promise.all(
        batch.map((route) =>
          this.prisma.transitRoute.upsert({
            where: { externalId: route.externalId },
            create: {
              externalId: route.externalId,
              shortName: route.shortName,
              longName: route.longName,
              color: route.color,
            },
            update: {
              shortName: route.shortName,
              longName: route.longName,
              color: route.color,
            },
          }),
        ),
      );

      this.logger.debug(
        `Upserted batch ${Math.floor(i / UPSERT_BATCH_SIZE) + 1}/${Math.ceil(routes.length / UPSERT_BATCH_SIZE)}`,
      );
    }
  }
}
