import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { ArcGisFeature, BaseArcGisClient } from './base-arcgis.client';

const DEFAULT_BASE_URL =
  'https://services2.arcgis.com/eJz9754Ox6TaFSC2/arcgis/rest/services/Transit_Calendar/FeatureServer/0';
const PAGE_SIZE = 500;

@Injectable()
export class ArcGisCalendarClient extends BaseArcGisClient {
  protected readonly logger = new Logger(ArcGisCalendarClient.name);
  private readonly baseUrl: string;

  constructor(private readonly config: ConfigService) {
    super();
    this.baseUrl = this.config.get<string>('ARCGIS_CALENDAR_URL') || DEFAULT_BASE_URL;
  }

  async fetchAllCalendar(): Promise<ArcGisFeature[]> {
    return this.fetchAll(
      this.baseUrl,
      'service_id,start_date,end_date,monday,tuesday,wednesday,thursday,friday,saturday,sunday',
      'calendar',
      PAGE_SIZE,
    );
  }
}
