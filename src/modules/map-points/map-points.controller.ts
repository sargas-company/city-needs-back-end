import { Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';

import { GetMapPointsDto } from './dto/get-map-points.dto';
import { IngestionService } from './ingestion/ingestion.service';
import { TransitCalendarIngestionService } from './ingestion/transit-calendar-ingestion.service';
import { TransitRouteShapesIngestionService } from './ingestion/transit-route-shapes-ingestion.service';
import { TransitRoutesIngestionService } from './ingestion/transit-routes-ingestion.service';
import { TransitStopRoutesIngestionService } from './ingestion/transit-stop-routes-ingestion.service';
import { TransitStopTimesIngestionService } from './ingestion/transit-stop-times-ingestion.service';
import { MapPointsService } from './map-points.service';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { SkipBusinessVerification } from '../../common/decorators/skip-business-verification.decorator';
import { DbUserAuthGuard } from '../../common/guards/db-user-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { successResponse } from '../../common/utils/response.util';

@ApiTags('Map Points')
@Controller('map-points')
export class MapPointsController {
  constructor(
    private readonly mapPointsService: MapPointsService,
    private readonly ingestionService: IngestionService,
    private readonly transitRoutesIngestionService: TransitRoutesIngestionService,
    private readonly transitStopRoutesIngestionService: TransitStopRoutesIngestionService,
    private readonly transitRouteShapesIngestionService: TransitRouteShapesIngestionService,
    private readonly transitCalendarIngestionService: TransitCalendarIngestionService,
    private readonly transitStopTimesIngestionService: TransitStopTimesIngestionService,
  ) {}

  @Get()
  @Public()
  @SkipBusinessVerification()
  @ApiOperation({ summary: 'Get map points within bounding box' })
  @ApiQuery({ name: 'minLat', required: true, type: Number })
  @ApiQuery({ name: 'maxLat', required: true, type: Number })
  @ApiQuery({ name: 'minLng', required: true, type: Number })
  @ApiQuery({ name: 'maxLng', required: true, type: Number })
  @ApiQuery({
    name: 'type',
    required: false,
    enum: ['BUS_STOP', 'TRANSIT_TERMINAL'],
  })
  async getMapPoints(@Query() dto: GetMapPointsDto) {
    const points = await this.mapPointsService.findByBounds(
      dto.minLat,
      dto.maxLat,
      dto.minLng,
      dto.maxLng,
      dto.type,
      dto.onlyActive,
    );

    return successResponse({ data: points, message: 'Map points retrieved' });
  }

  @Post('sync')
  @UseGuards(DbUserAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @SkipBusinessVerification()
  @ApiOperation({ summary: 'Manually trigger full ingestion chain (admin only)' })
  async triggerFullSync() {
    this.ingestionService.guardConcurrentSync();

    try {
      await this.ingestionService.syncAll();
      return successResponse({ data: null, message: 'Full sync completed' });
    } finally {
      this.ingestionService.releaseSyncLock();
    }
  }

  @Post('sync/stops')
  @UseGuards(DbUserAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @SkipBusinessVerification()
  @ApiOperation({ summary: 'Manually trigger stops sync (admin only)' })
  async triggerStopsSync() {
    this.ingestionService.guardConcurrentSync();

    try {
      await this.ingestionService.syncStops();
      return successResponse({ data: null, message: 'Stops sync completed' });
    } finally {
      this.ingestionService.releaseSyncLock();
    }
  }

  @Post('sync/routes')
  @UseGuards(DbUserAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @SkipBusinessVerification()
  @ApiOperation({ summary: 'Manually trigger transit routes sync (admin only)' })
  async triggerRoutesSync() {
    this.ingestionService.guardConcurrentSync();

    try {
      await this.transitRoutesIngestionService.syncRoutes();
      return successResponse({ data: null, message: 'Routes sync completed' });
    } finally {
      this.ingestionService.releaseSyncLock();
    }
  }

  @Post('sync/stop-routes')
  @UseGuards(DbUserAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @SkipBusinessVerification()
  @ApiOperation({ summary: 'Manually trigger stop-routes aggregation (admin only)' })
  async triggerStopRoutesSync() {
    this.ingestionService.guardConcurrentSync();

    try {
      await this.transitStopRoutesIngestionService.syncStopRoutes();
      return successResponse({ data: null, message: 'Stop-routes sync completed' });
    } finally {
      this.ingestionService.releaseSyncLock();
    }
  }

  @Post('sync/route-shapes')
  @UseGuards(DbUserAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @SkipBusinessVerification()
  @ApiOperation({ summary: 'Manually trigger route shapes sync (admin only)' })
  async triggerRouteShapesSync() {
    this.ingestionService.guardConcurrentSync();

    try {
      await this.transitRouteShapesIngestionService.syncRouteShapes();
      return successResponse({ data: null, message: 'Route shapes sync completed' });
    } finally {
      this.ingestionService.releaseSyncLock();
    }
  }

  @Post('sync/calendar')
  @UseGuards(DbUserAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @SkipBusinessVerification()
  @ApiOperation({ summary: 'Manually trigger calendar sync (admin only)' })
  async triggerCalendarSync() {
    this.ingestionService.guardConcurrentSync();

    try {
      await this.transitCalendarIngestionService.syncCalendar();
      return successResponse({ data: null, message: 'Calendar sync completed' });
    } finally {
      this.ingestionService.releaseSyncLock();
    }
  }

  @Post('sync/stop-times')
  @UseGuards(DbUserAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @SkipBusinessVerification()
  @ApiOperation({ summary: 'Manually trigger stop times sync (admin only)' })
  async triggerStopTimesSync() {
    this.ingestionService.guardConcurrentSync();

    try {
      await this.transitStopTimesIngestionService.syncStopTimes();
      return successResponse({ data: null, message: 'Stop times sync completed' });
    } finally {
      this.ingestionService.releaseSyncLock();
    }
  }
}
