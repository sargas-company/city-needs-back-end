import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { ArcGisFeature, BaseArcGisClient } from './base-arcgis.client';

const DEFAULT_TRIPS_URL =
  'https://services2.arcgis.com/eJz9754Ox6TaFSC2/arcgis/rest/services/Transit_Trips/FeatureServer/0';
const DEFAULT_STOP_TIMES_URL =
  'https://services2.arcgis.com/eJz9754Ox6TaFSC2/arcgis/rest/services/Transit_Stop_Times/FeatureServer/0';
const PAGE_SIZE = 2000;

@Injectable()
export class ArcGisTransitClient extends BaseArcGisClient {
  protected readonly logger = new Logger(ArcGisTransitClient.name);
  private readonly tripsUrl: string;
  private readonly stopTimesUrl: string;

  constructor(private readonly config: ConfigService) {
    super();
    this.tripsUrl = this.config.get<string>('ARCGIS_TRIPS_URL') || DEFAULT_TRIPS_URL;
    this.stopTimesUrl = this.config.get<string>('ARCGIS_STOP_TIMES_URL') || DEFAULT_STOP_TIMES_URL;
  }

  async fetchAllTrips(): Promise<ArcGisFeature[]> {
    return this.fetchAll(this.tripsUrl, 'trip_id,route_id,service_id', 'trips', PAGE_SIZE);
  }

  async fetchAllTripsWithShapes(): Promise<ArcGisFeature[]> {
    return this.fetchAll(
      this.tripsUrl,
      'trip_id,route_id,shape_id',
      'trips (with shapes)',
      PAGE_SIZE,
    );
  }

  async fetchAllStopTimes(): Promise<ArcGisFeature[]> {
    return this.fetchAll(
      this.stopTimesUrl,
      'stop_id,trip_id,arrival_time,stop_sequence',
      'stopTimes',
      PAGE_SIZE,
    );
  }
}
