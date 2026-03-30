import { Module } from '@nestjs/common';

import { ArcGisCalendarClient } from './ingestion/arcgis-calendar.client';
import { ArcGisRoutesClient } from './ingestion/arcgis-routes.client';
import { ArcGisShapesClient } from './ingestion/arcgis-shapes.client';
import { ArcGisTransitClient } from './ingestion/arcgis-transit.client';
import { ArcGisClient } from './ingestion/arcgis.client';
import { IngestionService } from './ingestion/ingestion.service';
import { TransitCalendarIngestionService } from './ingestion/transit-calendar-ingestion.service';
import { TransitRouteShapesIngestionService } from './ingestion/transit-route-shapes-ingestion.service';
import { TransitRoutesIngestionService } from './ingestion/transit-routes-ingestion.service';
import { TransitStopRoutesIngestionService } from './ingestion/transit-stop-routes-ingestion.service';
import { TransitStopTimesIngestionService } from './ingestion/transit-stop-times-ingestion.service';
import { MapPointsController } from './map-points.controller';
import { MapPointsService } from './map-points.service';
import { RoutesController } from './routes.controller';
import { RoutesService } from './routes.service';
import { StopsController } from './stops.controller';
import { StopsService } from './stops.service';
import { FirebaseModule } from '../../firebase/firebase.module';
import { PrismaModule } from '../../prisma/prisma.module';

@Module({
  imports: [PrismaModule, FirebaseModule],
  controllers: [MapPointsController, RoutesController, StopsController],
  providers: [
    MapPointsService,
    RoutesService,
    StopsService,
    IngestionService,
    ArcGisClient,
    ArcGisCalendarClient,
    ArcGisRoutesClient,
    ArcGisShapesClient,
    ArcGisTransitClient,
    TransitCalendarIngestionService,
    TransitRouteShapesIngestionService,
    TransitRoutesIngestionService,
    TransitStopRoutesIngestionService,
    TransitStopTimesIngestionService,
  ],
  exports: [MapPointsService],
})
export class MapPointsModule {}
