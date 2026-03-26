import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { ArcGisFeature, BaseArcGisClient } from './base-arcgis.client';

const DEFAULT_BASE_URL =
  'https://services2.arcgis.com/eJz9754Ox6TaFSC2/arcgis/rest/services/Transit_Shapes/FeatureServer/0';
const PAGE_SIZE = 2000;

@Injectable()
export class ArcGisShapesClient extends BaseArcGisClient {
  protected readonly logger = new Logger(ArcGisShapesClient.name);
  private readonly baseUrl: string;

  constructor(private readonly config: ConfigService) {
    super();
    this.baseUrl = this.config.get<string>('ARCGIS_SHAPES_URL') || DEFAULT_BASE_URL;
  }

  async fetchAllShapes(): Promise<ArcGisFeature[]> {
    return this.fetchAll(
      this.baseUrl,
      'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence',
      'shapes',
      PAGE_SIZE,
    );
  }
}
