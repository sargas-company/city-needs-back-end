import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';

import { BusinessCardDto } from './dto/business-card.dto';
import { BusinessSort } from './dto/business-sort.enum';
import { GetBusinessesQueryDto } from './dto/get-businesses-query.dto';
import { GetBusinessesResponseDto } from './dto/get-businesses-response.dto';
import { mapBusinessCard } from './mappers/map-business-card';
import { normalizeBusinessesQuery } from './query/normalize-businesses-query';
import { validateBusinessesQuery } from './query/validate-businesses-query';
import { buildBusinessesCountSql } from './sql/count/count-businesses.sql';
import { executeBusinessesQuery } from './sql/execute-businesses-query';
import { City } from '../../../common/config/cities.config';
import { CategoriesService } from '../../categories/categories.service';
import { BusinessSource, ExternalBusinessDto } from '../../google-places/dto/external-business.dto';
import { GooglePlacesDto } from '../../google-places/dto/google-places.dto';
import { GooglePlacesService } from '../../google-places/google-places.service';
import { UrlReachabilityService } from '../../google-places/url-reachability.service';
import { SearchTermsService } from '../../search-terms/search-terms.service';
import { ServiceRelationsService } from '../../service-relations/service-relations.service';
import { SmsService } from '../../sms/sms.service';

/** The part of a list builder row the card mapper reads. */
type BusinessCardRow = {
  id: string;
  distance?: number;
  isSaved?: boolean;
  isPremium?: boolean;
  isVerified?: boolean;
};

/** Cards in the "more options" block — a handful under the results, not a second list. */
const RELATED_BUSINESSES_LIMIT = 5;

@Injectable()
export class BusinessPublicService {
  private readonly logger = new Logger(BusinessPublicService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly googleFallback: GooglePlacesService,
    private readonly smsService: SmsService,
    private readonly searchTerms: SearchTermsService,
    private readonly urlReachability: UrlReachabilityService,
    private readonly serviceRelations: ServiceRelationsService,
    private readonly categories: CategoriesService,
  ) {}

  async getGoogleBusinessDetails(placeId: string): Promise<GooglePlacesDto | null> {
    const details = await this.googleFallback.placeDetails(placeId, 'manual');
    if (!details?.website) return details;

    try {
      const verdict = await this.urlReachability.check(details.website);
      // Only a proven-dead link is withheld; `unknown` (timeouts, bot protection) is passed
      // through, since hiding a live site is the worse failure.
      if (verdict === 'dead') return { ...details, website: undefined };
    } catch (e) {
      // Best-effort — the reachability check must never break the details response (§5.4)
      this.logger.warn(`website check degraded placeId=${placeId}: ${String(e)}`);
    }

    return details;
  }

  async getBusinesses(
    rawQuery: GetBusinessesQueryDto,
    userId?: string,
  ): Promise<GetBusinessesResponseDto> {
    // ---------------------------------------
    // 1. Normalize + validate
    // ---------------------------------------
    // Resolved here rather than inside the SQL layer: this is the last async
    // step before query building, so the builders stay synchronous.
    const [genericSearchTerms, categoryIds] = await Promise.all([
      this.searchTerms.getActiveTerms(),
      rawQuery.categoryId
        ? this.categories.getCategoryIdsWithDescendants(rawQuery.categoryId)
        : undefined,
    ]);

    const query = normalizeBusinessesQuery(rawQuery, userId, genericSearchTerms, categoryIds);
    validateBusinessesQuery(query);
    // ---------------------------------------
    // 2. totalCount
    // ---------------------------------------
    const countSql = buildBusinessesCountSql(query);
    const [{ total }] = await this.prisma.$queryRaw<{ total: number }[]>(countSql);

    // ---------------------------------------
    // 3. Execute SQL (list query)
    // ---------------------------------------
    const { rows, nextCursor, hasNextPage } = await executeBusinessesQuery(this.prisma, query);

    // Started before the Google fallback so both wait on the network together. Never rejects.
    const relatedPromise = this.findRelatedBusinesses(
      rawQuery,
      query.onlyGoogleBusinesses ? [] : rows,
      userId,
    );

    let externalRows: ExternalBusinessDto[] = [];

    if (this.googleFallback.shouldFallback(rows.length)) {
      try {
        // `search` and `categoryId` are independent filters — a user can have both set at once.
        // Google's legacy Nearby Search `type` enum doesn't cover most of our categories (only
        // "Realtors" maps to `real_estate_agency`), so we can't do structured type-based
        // filtering anyway. Text Search is free-text, so we just fold both signals into one
        // query string instead of letting one silently override the other.
        let category: { title: string } | null = null;
        if (query.categoryId) {
          category = await this.prisma.category.findUnique({
            where: { id: query.categoryId },
            select: { title: true },
          });
        }

        const queryTerms = [query.search, category?.title].filter((t): t is string => !!t);
        // Nothing to search Google for (no text, no resolved category) — skip the call.
        if (queryTerms.length > 0) {
          // `city` is optional here on purpose: if the user didn't filter by city,
          // GooglePlacesService.textSearch searches every configured city and merges results.
          externalRows = await this.googleFallback.textSearch({
            city: query.city as City | undefined,
            query: queryTerms.join(' '),
            radius: query.radiusMeters,
            openNow: query.openNow,
            bestPrice: query.hasBestPrice,
            lat: query.lat,
            lng: query.lng,
          });
        }
      } catch (e) {
        // Google fallback is best-effort — never break the main response because of it (§5.4)
        this.logger.warn(`google fallback degraded: ${String(e)}`);
      }
    }

    // ---------------------------------------
    // 3.1 Cap combined result at query.limit (CN always first).
    // `rows.length` is always <= query.limit (executeBusinessesQuery already
    // enforces this), so the remaining slot count is never negative.
    // ---------------------------------------
    externalRows = externalRows.slice(0, query.limit - rows.length);

    // Auto-invite is best-effort — never let it break the search response (§B4).
    // Skip the Place Details call entirely for businesses already invited (avoids
    // burning Google quota on repeat search results for the same place).
    // temporarily disabled by client request

    // externalRows.forEach((row) => {
    //   this.smsService
    //     .hasVendorInviteBeenSent(row.placeId)
    //     .then(async (alreadyInvited) => {
    //       if (alreadyInvited) return;
    //
    //       const placeDetails = await this.googleFallback.placeDetails(row.placeId);
    //       if (placeDetails?.international_phone_number) {
    //         await this.smsService.sendBusinessInviteSms(
    //           placeDetails.international_phone_number,
    //           row.placeId,
    //         );
    //       }
    //     })
    //     .catch((e) => {
    //       this.logger.warn(`vendor auto-invite degraded placeId=${row.placeId}: ${String(e)}`);
    //     });
    // });

    // ---------------------------------------
    // 4. Empty result
    // ---------------------------------------
    if (rows.length === 0 || query.onlyGoogleBusinesses) {
      const related = await relatedPromise;

      return {
        data: [...externalRows],
        ...(related && { related }),
        meta: {
          nextCursor: null,
          hasNextPage: false,
          totalCount: externalRows.length + (related?.length ?? 0),
        },
      };
    }

    // ---------------------------------------
    // 5. Load business entities + map DTO
    // ---------------------------------------
    const [cnData, related] = await Promise.all([this.loadBusinessCards(rows), relatedPromise]);

    // ---------------------------------------
    // 7. Final response
    // ---------------------------------------
    return {
      data: [...cnData, ...externalRows],
      ...(related && { related }),
      meta: {
        nextCursor,
        hasNextPage,
        totalCount: externalRows.length + rows.length + (related?.length ?? 0),
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  /**
   * "More options for your need": businesses found by terms related to `relatedSearch`, for the
   * block under the results. `undefined` when the block was not asked for.
   *
   * `relatedSearch` is separate from `search` because the screens differ: search results ask
   * for related to the same text, while the need success screen lists its best matches by
   * category and asks for related to the need description.
   *
   * Runs the same pipeline as the list — normalize, validate, builder, card mapper — with the
   * exact search condition replaced by the related one, the same coordinates and none of the
   * other filters. The cards already on this page are excluded. Only for the first page: the
   * block belongs under it, and repeating it for every next page would inflate `totalCount`.
   *
   * Best-effort: a failure leaves the block empty instead of failing the whole response.
   */
  private async findRelatedBusinesses(
    rawQuery: GetBusinessesQueryDto,
    shownRows: BusinessCardRow[],
    userId?: string,
  ): Promise<BusinessCardDto[] | undefined> {
    const relatedSearch = rawQuery.relatedSearch?.trim();

    if (!relatedSearch || rawQuery.cursor) {
      return undefined;
    }

    try {
      const terms = await this.serviceRelations.getRelatedTerms(relatedSearch);

      // The dictionary does not cover this search — a normal outcome, not an error.
      if (terms.length === 0) {
        return [];
      }

      const { lat, lng, withinKm } = rawQuery;
      const hasCoordinates = lat !== undefined && lng !== undefined;
      const genericSearchTerms = await this.searchTerms.getActiveTerms();

      const query = normalizeBusinessesQuery(
        {
          sort: hasCoordinates ? BusinessSort.NEARBY : BusinessSort.POPULAR,
          ...(hasCoordinates && { lat, lng, withinKm }),
          limit: RELATED_BUSINESSES_LIMIT,
        },
        userId,
        genericSearchTerms,
      );
      validateBusinessesQuery(query);

      const { rows } = await executeBusinessesQuery(this.prisma, {
        ...query,
        relatedSearch: {
          terms,
          excludeIds: shownRows.map((row) => row.id),
          genericSearchTerms,
        },
      });

      return await this.loadBusinessCards(rows);
    } catch (e) {
      this.logger.warn(`related businesses degraded: ${String(e)}`);
      return [];
    }
  }

  /** Loads the rows a list builder returned and maps them to cards, keeping the builder's order. */
  private async loadBusinessCards(rows: BusinessCardRow[]): Promise<BusinessCardDto[]> {
    if (rows.length === 0) {
      return [];
    }

    const businesses = await this.prisma.business.findMany({
      where: { id: { in: rows.map((r) => r.id) } },
      include: {
        logo: { select: { url: true } },
        category: { select: { id: true, title: true, slug: true } },
        businessCategories: {
          select: { category: { select: { id: true, title: true, slug: true } } },
        },
        address: { select: { city: true } },
        location: { select: { lat: true, lng: true } },
      },
    });

    const businessMap = new Map(businesses.map((b) => [b.id, b]));

    return rows
      .map((row) => {
        const business = businessMap.get(row.id);
        if (!business) return null;

        return mapBusinessCard(business, {
          distance: row.distance,
          isSaved: row.isSaved,
          isPremium: row.isPremium,
          isVerified: row.isVerified,
          source: BusinessSource.CN,
        });
      })
      .filter((item): item is BusinessCardDto => item !== null);
  }
}
