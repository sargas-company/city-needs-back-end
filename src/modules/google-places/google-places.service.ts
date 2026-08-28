import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { City, CITIES } from 'src/common/config/cities.config';
import { GOOGLE_TIMEOUT_MS } from 'src/modules/locations/locations.service';
import { haversineDistance } from 'src/modules/pois/poi-dedupe.util';
import { RedisService } from 'src/redis/redis.service';

import { BusinessSource, ExternalBusinessDto } from './dto/external-business.dto';
import { GooglePlacesDto } from './dto/google-places.dto';
import { GooglePlacesError } from './errors/google-places-error';

const GOOGLE_TEXT_SEARCH_URL = 'https://maps.googleapis.com/maps/api/place/textsearch/json';
const GOOGLE_PLACE_DETAILS_URL = 'https://maps.googleapis.com/maps/api/place/details/json';

const PLACE_DETAILS_FIELDS = 'place_id,international_phone_number';

const MANUAL_PLACE_DETAILS_FIELDS = 'place_id,rating,name,website,url,opening_hours,icon';

interface TextSearchParams {
  query: string;
  radius?: number;
  openNow?: boolean;
  bestPrice?: boolean;
  lat?: number;
  lng?: number;
}

@Injectable()
export class GooglePlacesService {
  private readonly logger = new Logger(GooglePlacesService.name);
  private readonly apiKey = process.env.GOOGLE_PLACES_API_KEY!;

  constructor(
    private readonly config: ConfigService,
    private readonly redis: RedisService,
  ) {}

  // ======================================================
  // Google Text Search (legacy)
  // ======================================================

  async textSearch(input: TextSearchParams & { city?: City }): Promise<ExternalBusinessDto[]> {
    // Explicit coordinates already pin down a single location, independent of any city center —
    // search it once instead of replaying the identical request for every configured city.
    if (input.lat != null && input.lng != null) {
      return this.textSearchAtLocation({
        lat: input.lat,
        lng: input.lng,
        query: input.query,
        radius: input.radius,
        openNow: input.openNow,
        bestPrice: input.bestPrice,
      });
    }

    // Google's `location` + `radius` bias is a single circle (max 50km), and our cities are
    // ~250km apart, so one call can't cover both. When no city is given, search every
    // configured city and merge the results instead of picking one arbitrarily.
    const cities: City[] = input.city ? [input.city] : (Object.keys(CITIES) as City[]);

    const settled = await Promise.allSettled(
      cities.map((city) => {
        const { center } = CITIES[city];
        return this.textSearchAtLocation({
          lat: center.lat,
          lng: center.lng,
          query: input.query,
          radius: input.radius,
          openNow: input.openNow,
          bestPrice: input.bestPrice,
          cacheLabel: city,
        });
      }),
    );

    // Explicit single city: keep throwing on failure so the caller's own try/catch
    // (best-effort graceful degradation) still applies exactly as before.
    if (cities.length === 1 && settled[0].status === 'rejected') {
      throw settled[0].reason;
    }

    // Multiple cities: one city's failure shouldn't wipe out valid results from another.
    const merged = settled.flatMap((outcome, i) => {
      if (outcome.status === 'fulfilled') return outcome.value;
      this.logger.warn(`textSearch failed for city=${cities[i]}: ${String(outcome.reason)}`);
      return [];
    });

    // Dedupe in case the same place is returned by more than one city's search.
    const seen = new Set<string>();
    return merged.filter((place) => {
      if (seen.has(place.placeId)) return false;
      seen.add(place.placeId);
      return true;
    });
  }

  private async textSearchAtLocation(
    input: Omit<TextSearchParams, 'lat' | 'lng'> & {
      lat: number;
      lng: number;
      // City name when searching by a city's center; omitted for explicit coordinates, in
      // which case the cache key is derived from the (rounded) coordinates instead.
      cacheLabel?: string;
    },
  ): Promise<ExternalBusinessDto[]> {
    const { lat, lng, query } = input;
    const radius = input.radius ?? Number(this.defaultRadiusM());
    const locationLabel = input.cacheLabel ?? `${lat.toFixed(3)},${lng.toFixed(3)}`;
    const cacheKey = `gp:text:${locationLabel}:${radius}:${query}:${input.openNow ? 1 : 0}:${input.bestPrice ? 1 : 0}`;
    const cached = await this.redis.getJson<ExternalBusinessDto[]>(cacheKey);
    if (cached) return cached;

    try {
      const response = await axios.get(GOOGLE_TEXT_SEARCH_URL, {
        timeout: GOOGLE_TIMEOUT_MS,
        params: {
          query,
          location: `${lat},${lng}`,
          ...(input.openNow && { opennow: true }),
          ...(input.bestPrice && { maxprice: 0 }),
          radius,
          key: this.apiKey,
        },
      });

      if (response.data.status !== 'OK' && response.data.status !== 'ZERO_RESULTS') {
        throw new GooglePlacesError(`textSearch status=${response.data.status}`);
      }
      const results = response.data.results ?? [];

      const normalized = results
        .map((r: any) => this.normalizeBusiness(r))
        .filter((b: ExternalBusinessDto | null): b is ExternalBusinessDto => b !== null);

      // Google's `location` + `radius` on Text Search is only a ranking bias, not a hard
      // filter — it can return places far outside the requested area when they match the
      // query text well. Enforce the radius ourselves so callers get what they asked for.
      const withinRadius = normalized.filter(
        (b: ExternalBusinessDto) =>
          haversineDistance(lat, lng, b.location.lat, b.location.lng) <= radius,
      );

      const droppedCount = normalized.length - withinRadius.length;
      if (droppedCount > 0) {
        this.logger.warn(
          `textSearch dropped ${droppedCount} result(s) outside radius for ${locationLabel}`,
        );
      }

      await this.redis.setJson(cacheKey, withinRadius, this.cacheTtlSec());
      return withinRadius;
    } catch (e) {
      if (e instanceof GooglePlacesError) throw e;
      throw new GooglePlacesError('textSearch failed', e);
    }
  }

  // ======================================================
  // Google Place Details (legacy) — on-demand, not cached
  // ======================================================

  async placeDetails(placeId: string, method?: 'auto' | 'manual'): Promise<GooglePlacesDto | null> {
    try {
      const response = await axios.get(GOOGLE_PLACE_DETAILS_URL, {
        timeout: GOOGLE_TIMEOUT_MS,
        params: {
          place_id: placeId,
          key: this.apiKey,
          fields: method === 'manual' ? MANUAL_PLACE_DETAILS_FIELDS : PLACE_DETAILS_FIELDS,
        },
      });

      if (response.data.status !== 'OK') {
        return null;
      }

      return response.data.result;
    } catch (e) {
      throw new GooglePlacesError('placeDetails failed', e);
    }
  }

  shouldFallback(cnCount: number): boolean {
    if (this.isFallbackEnabled().trim() === 'false') return false;
    return cnCount < this.fallbackThreshold();
  }

  // normalize returning business information
  normalizeBusiness(p: any): ExternalBusinessDto | null {
    const name: string = p.name;
    const lat: number = p.geometry?.location?.lat;
    const lng: number = p.geometry?.location?.lng;
    const businessStatus: string = p.business_status;

    if (!name || lat == null || lng == null || businessStatus !== 'OPERATIONAL') return null;

    return {
      source: BusinessSource.GOOGLE,
      placeId: p.place_id,
      name,
      icon: p.icon,
      rating: p.rating,
      location: {
        lat,
        lng,
      },
      address: p.formatted_address ?? p.vicinity,
      mapsUrl: `https://www.google.com/maps/place/?q=place_id:${p.place_id}`,
    };
  }

  // ======================================================
  // Helpers
  // ======================================================

  private cacheTtlSec(): number {
    return this.config.get<number>('GOOGLE_FALLBACK_CACHE_TTL_S', 1200);
  }

  private isFallbackEnabled(): string {
    return this.config.get<string>('GOOGLE_FALLBACK_ENABLED', 'true');
  }

  private fallbackThreshold(): number {
    return this.config.get<number>('GOOGLE_FALLBACK_THRESHOLD', 5);
  }

  private defaultRadiusM(): number {
    return this.config.get<number>('GOOGLE_FALLBACK_RADIUS_M', 5000);
  }
}
