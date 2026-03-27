import { randomUUID } from 'crypto';

import { Injectable, Logger } from '@nestjs/common';

import {
  extractSubtype,
  filterRelevantCategories,
  isRelevantAttraction,
  mapCategoriesToPoiType,
} from './poi-category.mapper';
import { generateDedupeKey, normalizeName } from './poi-dedupe.util';
import {
  GEOAPIFY_ATTRACTION_CATEGORIES,
  GEOAPIFY_DEFAULT_LIMIT,
  GEOAPIFY_PUBLIC_SERVICE_CATEGORIES,
  GEOAPIFY_RATE_LIMIT_DELAY_MS,
  POI_SOURCE,
  SASKATCHEWAN_CITIES,
} from './poi.constants';
import { PoisService } from './pois.service';
import { GeoapifyClient } from '../../integrations/geoapify/geoapify.client';

import type {
  CityConfig,
  GeoapifyPlace,
  ImportStats,
  ImportSummary,
  PoiCreateInput,
} from './poi.types';

interface ImportOptions {
  dryRun?: boolean;
  cities?: string[];
  categories?: string[];
}

@Injectable()
export class PoiImportService {
  private readonly logger = new Logger(PoiImportService.name);

  constructor(
    private readonly geoapifyClient: GeoapifyClient,
    private readonly poisService: PoisService,
  ) {}

  /**
   * Runs the full import for Saskatchewan attractions.
   */
  async runImport(options: ImportOptions = {}): Promise<ImportSummary> {
    const startTime = Date.now();
    const batchId = randomUUID();

    const { dryRun = false, cities, categories } = options;

    // Determine which cities to import
    const citiesToImport = cities
      ? SASKATCHEWAN_CITIES.filter((c) =>
          cities.some((name) => c.name.toLowerCase() === name.toLowerCase()),
        )
      : SASKATCHEWAN_CITIES;

    // Determine which categories to use
    const categoriesToImport = categories?.length
      ? categories
      : [...GEOAPIFY_ATTRACTION_CATEGORIES, ...GEOAPIFY_PUBLIC_SERVICE_CATEGORIES];

    this.logger.log(`Starting POI import for ${citiesToImport.length} cities`);
    this.logger.log(`Categories: ${categoriesToImport.length} total`);
    this.logger.log(`Batch ID: ${batchId}`);
    this.logger.log(`Dry run: ${dryRun}`);

    const summary: ImportSummary = {
      totalFetched: 0,
      totalCreated: 0,
      totalUpdated: 0,
      totalMerged: 0,
      totalErrors: 0,
      byCity: {},
      duration: 0,
    };

    for (const city of citiesToImport) {
      this.logger.log(`\n=== Processing ${city.name}, ${city.province} ===`);
      summary.byCity[city.name] = [];

      const cityStats = await this.importCityAttractions(city, categoriesToImport, batchId, dryRun);

      summary.byCity[city.name] = cityStats;

      for (const stats of cityStats) {
        summary.totalFetched += stats.fetched;
        summary.totalCreated += stats.created;
        summary.totalUpdated += stats.updated;
        summary.totalMerged += stats.merged;
        summary.totalErrors += stats.errors;
      }
    }

    summary.duration = Date.now() - startTime;

    this.logSummary(summary);

    return summary;
  }

  /**
   * Imports attractions for a single city across all categories.
   */
  private async importCityAttractions(
    city: CityConfig,
    categories: string[],
    batchId: string,
    dryRun: boolean,
  ): Promise<ImportStats[]> {
    const allStats: ImportStats[] = [];

    // Process categories in batches to avoid overwhelming the API
    // Group related categories together for single API call
    const categoryGroups = this.groupCategories(categories);

    for (const categoryGroup of categoryGroups) {
      const stats: ImportStats = {
        city: city.name,
        category: categoryGroup.join(', '),
        fetched: 0,
        created: 0,
        updated: 0,
        merged: 0,
        errors: 0,
      };

      this.logger.log(`Fetching: ${categoryGroup.join(', ')}`);

      try {
        const places = await this.fetchAllPlacesForCategory(city, categoryGroup);
        stats.fetched = places.length;

        this.logger.log(`Fetched ${places.length} places`);

        if (!dryRun) {
          for (const place of places) {
            try {
              const result = await this.processPlace(place, city, batchId);
              if (result.created) stats.created++;
              if (result.updated) stats.updated++;
              if (result.merged) stats.merged++;
            } catch (error) {
              stats.errors++;
              this.logger.warn(`Error processing place ${place.place_id}: ${String(error)}`);
            }
          }
        }

        this.logger.log(
          `Results: ${stats.created} created, ${stats.updated} updated, ${stats.merged} merged, ${stats.errors} errors`,
        );
      } catch (error) {
        stats.errors++;
        this.logger.error(`Error fetching category ${categoryGroup.join(',')}: ${String(error)}`);
      }

      allStats.push(stats);
    }

    return allStats;
  }

  /**
   * Groups categories for efficient API calls.
   */
  private groupCategories(categories: string[]): string[][] {
    // Group by top-level category to reduce API calls
    const groups: Map<string, string[]> = new Map();

    for (const category of categories) {
      const topLevel = category.split('.')[0];
      if (!groups.has(topLevel)) {
        groups.set(topLevel, []);
      }
      groups.get(topLevel)!.push(category);
    }

    // Return groups, splitting large groups if needed
    const result: string[][] = [];
    for (const group of groups.values()) {
      // API allows multiple categories, but keep it reasonable
      if (group.length <= 5) {
        result.push(group);
      } else {
        // Split into smaller groups
        for (let i = 0; i < group.length; i += 5) {
          result.push(group.slice(i, i + 5));
        }
      }
    }

    return result;
  }

  /**
   * Fetches all places for a category group with pagination.
   */
  private async fetchAllPlacesForCategory(
    city: CityConfig,
    categories: string[],
  ): Promise<GeoapifyPlace[]> {
    const allPlaces: GeoapifyPlace[] = [];
    const seenIds = new Set<string>();

    const generator = this.geoapifyClient.fetchAllPlaces(
      categories,
      city,
      GEOAPIFY_DEFAULT_LIMIT,
      GEOAPIFY_RATE_LIMIT_DELAY_MS,
    );

    for await (const response of generator) {
      for (const feature of response.features || []) {
        const place = feature.properties;

        // Skip if no name or already seen
        if (!place.name || seenIds.has(place.place_id)) {
          continue;
        }

        // Skip if not a relevant attraction
        if (!isRelevantAttraction(place.categories || [])) {
          continue;
        }

        seenIds.add(place.place_id);
        allPlaces.push(place);
      }
    }

    return allPlaces;
  }

  /**
   * Processes a single place from Geoapify into our DB.
   */
  private async processPlace(
    place: GeoapifyPlace,
    city: CityConfig,
    batchId: string,
  ): Promise<{ created: boolean; updated: boolean; merged: boolean }> {
    const categories = place.categories || [];
    const relevantCategories = filterRelevantCategories(categories);

    const poiType = mapCategoriesToPoiType(relevantCategories);
    const subtype = extractSubtype(relevantCategories);
    const normalizedName = normalizeName(place.name || '');

    const input: PoiCreateInput = {
      source: POI_SOURCE,
      sourceId: place.place_id,
      city: city.name,
      province: city.province,
      country: city.country,
      name: place.name || 'Unknown',
      normalizedName,
      latitude: place.lat,
      longitude: place.lon,
      type: poiType,
      subtype,
      description: place.description || null,
      address: this.formatAddress(place),
      postalCode: place.postcode || null,
      district: place.district || place.suburb || null,
      website: place.website || null,
      phone: place.phone || null,
      categoriesRaw: relevantCategories,
      raw: place.datasource?.raw || null,
      dedupeKey: generateDedupeKey(normalizedName, poiType, place.lat, place.lon),
      importBatchId: batchId,
    };

    const result = await this.poisService.upsertPoi(input);

    return {
      created: result.created,
      updated: result.updated,
      merged: result.merged,
    };
  }

  /**
   * Formats address from place data.
   */
  private formatAddress(place: GeoapifyPlace): string | null {
    // Try formatted address first
    if (place.formatted) {
      return place.formatted;
    }

    // Build from components
    const parts: string[] = [];

    if (place.housenumber && place.street) {
      parts.push(`${place.housenumber} ${place.street}`);
    } else if (place.street) {
      parts.push(place.street);
    } else if (place.address_line1) {
      parts.push(place.address_line1);
    }

    if (place.city) {
      parts.push(place.city);
    }

    if (place.state) {
      parts.push(place.state);
    }

    if (place.postcode) {
      parts.push(place.postcode);
    }

    return parts.length > 0 ? parts.join(', ') : null;
  }

  /**
   * Logs the import summary.
   */
  private logSummary(summary: ImportSummary): void {
    this.logger.log('\n========================================');
    this.logger.log('IMPORT SUMMARY');
    this.logger.log('========================================');

    for (const [cityName, stats] of Object.entries(summary.byCity)) {
      this.logger.log(`\n${cityName}:`);
      const cityTotal = { fetched: 0, created: 0, updated: 0, merged: 0, errors: 0 };

      for (const s of stats) {
        cityTotal.fetched += s.fetched;
        cityTotal.created += s.created;
        cityTotal.updated += s.updated;
        cityTotal.merged += s.merged;
        cityTotal.errors += s.errors;
      }

      this.logger.log(`  Fetched: ${cityTotal.fetched}`);
      this.logger.log(`  Created: ${cityTotal.created}`);
      this.logger.log(`  Updated: ${cityTotal.updated}`);
      this.logger.log(`  Merged:  ${cityTotal.merged}`);
      this.logger.log(`  Errors:  ${cityTotal.errors}`);
    }

    this.logger.log('\n----------------------------------------');
    this.logger.log('TOTALS:');
    this.logger.log(`  Fetched: ${summary.totalFetched}`);
    this.logger.log(`  Created: ${summary.totalCreated}`);
    this.logger.log(`  Updated: ${summary.totalUpdated}`);
    this.logger.log(`  Merged:  ${summary.totalMerged}`);
    this.logger.log(`  Errors:  ${summary.totalErrors}`);
    this.logger.log(`  Duration: ${Math.round(summary.duration / 1000)}s`);
    this.logger.log('========================================\n');
  }
}
