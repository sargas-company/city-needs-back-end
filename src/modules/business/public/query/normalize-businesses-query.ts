import { tokenizeSearch } from './tokenize-search';
import { CITIES } from '../../../../common/config/cities.config';
import { BusinessSort } from '../dto/business-sort.enum';
import { GetBusinessesQueryDto } from '../dto/get-businesses-query.dto';
import { RelatedSearchInput } from '../sql/fragments/related-search.sql';

export type NormalizedBusinessesQuery = {
  sort: BusinessSort;

  hasExplicitSort: boolean;
  hasBestPrice: boolean;
  hasTopRated: boolean;

  search?: string;
  searchTokens?: string[];
  /**
   * Admin-managed generic terms, resolved by the caller and carried on the query
   * so the SQL layer can stay synchronous. See SearchTermsService.getActiveTerms.
   */
  genericSearchTerms: string[];
  /**
   * Set only by the "more options" block (`relatedSearch` of `GET /businesses`): businesses
   * are matched by related terms instead of `search`. Never set together with
   * `search` or `availabilityDate`.
   */
  relatedSearch?: RelatedSearchInput;
  categoryId?: string;
  /**
   * `categoryId` plus its subcategories, resolved by the caller like `genericSearchTerms`.
   * Set whenever `categoryId` is. The SQL filters by these; the cursor hash keeps `categoryId`.
   */
  categoryIds?: string[];
  city?: string;
  onlyGoogleBusinesses?: boolean;

  priceMin?: number;
  priceMax?: number;

  openNow: boolean;

  lat?: number;
  lng?: number;
  radiusMeters?: 1000 | 3000 | 5000;

  availabilityDate?: string;
  availabilityTime?: string;

  limit: number;
  cursor?: string;

  userId?: string;
};

/**
 * Normalize layer
 *
 * Responsibilities:
 * - resolve aliases (bestPrice / topRated)
 * - resolve default sort
 * - canonicalize query shape
 * - DO NOT throw errors
 * - DO NOT validate business rules
 */
export function normalizeBusinessesQuery(
  query: GetBusinessesQueryDto,
  userId?: string,
  genericSearchTerms: string[] = [],
  categoryIds?: string[],
): NormalizedBusinessesQuery {
  const hasExplicitSort = !!query.sort;
  const hasBestPrice = query.bestPrice === true;
  const hasTopRated = query.topRated === true;

  let sort = query.sort;

  // -----------------------------------------
  // Resolve aliases (flags override sort)
  // -----------------------------------------
  if (hasBestPrice) {
    sort = BusinessSort.PRICE_ASC;
  }

  if (hasTopRated) {
    sort = BusinessSort.TOP_RATED;
  }

  // -----------------------------------------
  // Default sort
  // -----------------------------------------
  if (!sort) {
    sort = BusinessSort.POPULAR;
  }

  // -----------------------------------------
  // Normalize search
  // -----------------------------------------
  const search =
    typeof query.search === 'string' && query.search.trim().length > 0
      ? query.search.trim()
      : undefined;

  const searchTokens = search ? tokenizeSearch(search) : undefined;

  // -----------------------------------------
  // Normalize availability
  // -----------------------------------------
  const availabilityDate =
    typeof query.availabilityDate === 'string' && query.availabilityDate.trim().length > 0
      ? query.availabilityDate.trim()
      : undefined;

  const availabilityTime =
    typeof query.availabilityTime === 'string' && query.availabilityTime.trim().length > 0
      ? query.availabilityTime.trim()
      : undefined;

  // -----------------------------------------
  // Normalize numbers
  // -----------------------------------------
  const priceMin = typeof query.priceMin === 'number' ? query.priceMin : undefined;

  const priceMax = typeof query.priceMax === 'number' ? query.priceMax : undefined;

  // -----------------------------------------
  // Normalize booleans
  // -----------------------------------------
  const openNow = query.openNow === true;

  const onlyGoogleBusinesses = query.onlyGoogleBusinesses === true;

  // -----------------------------------------
  // Normalize radius
  // -----------------------------------------
  const withinKm = query.withinKm;
  let radiusMeters: 1000 | 3000 | 5000 | undefined;

  switch (withinKm) {
    case 1:
      radiusMeters = 1000;
      break;
    case 3:
      radiusMeters = 3000;
      break;
    case 5:
      radiusMeters = 5000;
      break;
  }

  // -----------------------------------------
  // Resolve geo anchor
  //
  // When a radius/nearby search is actually happening and a city filter is
  // selected, anchor the distance calculation to that city's hardcoded
  // center instead of trusting client-supplied lat/lng — the client's GPS
  // position may belong to a different city than the one being filtered on.
  // -----------------------------------------
  let lat = typeof query.lat === 'number' ? query.lat : undefined;
  let lng = typeof query.lng === 'number' ? query.lng : undefined;

  const needsGeoAnchor = radiusMeters !== undefined || sort === BusinessSort.NEARBY;

  if (needsGeoAnchor && query.city && CITIES[query.city]) {
    ({ lat, lng } = CITIES[query.city].center);
  }

  // -----------------------------------------
  // Normalize pagination
  // -----------------------------------------
  const limit = typeof query.limit === 'number' && query.limit > 0 ? query.limit : 10;

  const cursor =
    typeof query.cursor === 'string' && query.cursor.length > 0 ? query.cursor : undefined;

  return {
    sort,

    hasExplicitSort,
    hasBestPrice,
    hasTopRated,

    search,
    searchTokens,
    genericSearchTerms,
    categoryId: query.categoryId,
    // Without a resolved list the filter degrades to the exact category.
    categoryIds: query.categoryId ? (categoryIds ?? [query.categoryId]) : undefined,
    city: query.city,
    onlyGoogleBusinesses,

    priceMin,
    priceMax,

    openNow,

    lat,
    lng,

    radiusMeters,

    availabilityDate,
    availabilityTime,

    limit,
    cursor,

    userId,
  };
}
