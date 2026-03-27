import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { CityConfig, GeoapifyPlacesResponse } from '../../modules/pois/poi.types';

const GEOAPIFY_PLACES_URL = 'https://api.geoapify.com/v2/places';

interface FetchPlacesParams {
  categories: string[];
  city: CityConfig;
  limit: number;
  offset: number;
}

@Injectable()
export class GeoapifyClient {
  private readonly logger = new Logger(GeoapifyClient.name);
  private readonly apiKey: string;

  constructor(private readonly configService: ConfigService) {
    const apiKey = this.configService.get<string>('GEOAPIFY_API_KEY');
    if (!apiKey) {
      throw new Error('GEOAPIFY_API_KEY environment variable is not set');
    }
    this.apiKey = apiKey;
  }

  /**
   * Fetches places from Geoapify API for given categories and city bbox.
   */
  async fetchPlaces(params: FetchPlacesParams): Promise<GeoapifyPlacesResponse> {
    const { categories, city, limit, offset } = params;

    const categoryParam = categories.join(',');
    const filterParam = `rect:${city.bbox.minLon},${city.bbox.minLat},${city.bbox.maxLon},${city.bbox.maxLat}`;

    const url = new URL(GEOAPIFY_PLACES_URL);
    url.searchParams.set('categories', categoryParam);
    url.searchParams.set('filter', filterParam);
    url.searchParams.set('limit', limit.toString());
    url.searchParams.set('offset', offset.toString());
    url.searchParams.set('apiKey', this.apiKey);

    this.logger.debug(`Fetching places: ${url.toString().replace(this.apiKey, '***')}`);

    const response = await fetch(url.toString());

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Geoapify API error: ${response.status} ${response.statusText} - ${errorText}`);
    }

    const data = (await response.json()) as GeoapifyPlacesResponse;
    return data;
  }

  /**
   * Fetches all places for given categories with automatic pagination.
   * Yields batches of places to allow streaming processing.
   */
  async *fetchAllPlaces(
    categories: string[],
    city: CityConfig,
    limitPerPage: number = 100,
    rateLimitDelayMs: number = 250,
  ): AsyncGenerator<GeoapifyPlacesResponse> {
    let offset = 0;
    let hasMore = true;

    while (hasMore) {
      const response = await this.fetchPlaces({
        categories,
        city,
        limit: limitPerPage,
        offset,
      });

      yield response;

      const fetchedCount = response.features?.length ?? 0;
      this.logger.debug(
        `Fetched ${fetchedCount} places for ${city.name} at offset ${offset}`,
      );

      if (fetchedCount < limitPerPage) {
        hasMore = false;
      } else {
        offset += limitPerPage;
        // Rate limiting delay
        await this.sleep(rateLimitDelayMs);
      }
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
