import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { ArcGisFeature, BaseArcGisClient } from './base-arcgis.client';

const DEFAULT_BASE_URL =
  'https://services2.arcgis.com/eJz9754Ox6TaFSC2/arcgis/rest/services/Transit_Routes/FeatureServer/0';
const PAGE_SIZE = 500;

@Injectable()
export class ArcGisRoutesClient extends BaseArcGisClient {
  protected readonly logger = new Logger(ArcGisRoutesClient.name);
  private readonly baseUrl: string;

  constructor(private readonly config: ConfigService) {
    super();
    this.baseUrl = this.config.get<string>('ARCGIS_ROUTES_URL') || DEFAULT_BASE_URL;
  }

  async fetchAllRoutes(): Promise<ArcGisFeature[]> {
    return this.fetchAll(this.baseUrl, '*', 'routes', PAGE_SIZE);
  }
}
