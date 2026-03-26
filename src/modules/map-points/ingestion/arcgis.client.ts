import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { ArcGisFeature, BaseArcGisClient } from './base-arcgis.client';

export { ArcGisFeature } from './base-arcgis.client';

const DEFAULT_BASE_URL =
  'https://gis.saskatoon.ca/arcgis/rest/services/EXT/TransitStops/MapServer/0';
const PAGE_SIZE = 500;

@Injectable()
export class ArcGisClient extends BaseArcGisClient {
  protected readonly logger = new Logger(ArcGisClient.name);
  private readonly baseUrl: string;

  constructor(private readonly config: ConfigService) {
    super();
    this.baseUrl = this.config.get<string>('ARCGIS_TRANSIT_URL') || DEFAULT_BASE_URL;
  }

  async fetchAllStops(): Promise<ArcGisFeature[]> {
    return this.fetchAll(this.baseUrl, '*', 'stops', PAGE_SIZE);
  }
}
