import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';

import { BusinessCardDto } from './dto/business-card.dto';
import { GetBusinessesQueryDto } from './dto/get-businesses-query.dto';
import { GetBusinessesResponseDto } from './dto/get-businesses-response.dto';
import { mapBusinessCard } from './mappers/map-business-card';
import { normalizeBusinessesQuery } from './query/normalize-businesses-query';
import { validateBusinessesQuery } from './query/validate-businesses-query';
import { buildBusinessesCountSql } from './sql/count/count-businesses.sql';
import { executeBusinessesQuery } from './sql/execute-businesses-query';
import { City } from '../../../common/config/cities.config';
import { BusinessSource, ExternalBusinessDto } from '../../google-places/dto/external-business.dto';
import { GooglePlacesDto } from '../../google-places/dto/google-places.dto';
import { GooglePlacesService } from '../../google-places/google-places.service';
import { UrlReachabilityService } from '../../google-places/url-reachability.service';
import { SearchTermsService } from '../../search-terms/search-terms.service';
import { SmsService } from '../../sms/sms.service';

@Injectable()
export class BusinessPublicService {
  private readonly logger = new Logger(BusinessPublicService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly googleFallback: GooglePlacesService,
    private readonly smsService: SmsService,
    private readonly searchTerms: SearchTermsService,
    private readonly urlReachability: UrlReachabilityService,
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
    const genericSearchTerms = await this.searchTerms.getActiveTerms();

    const query = normalizeBusinessesQuery(rawQuery, userId, genericSearchTerms);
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
      return {
        data: [...externalRows],
        meta: {
          nextCursor: null,
          hasNextPage: false,
          totalCount: externalRows.length,
        },
      };
    }

    // ---------------------------------------
    // 5. Load business entities
    // ---------------------------------------
    const ids = rows.map((r) => r.id);

    const businesses = await this.prisma.business.findMany({
      where: { id: { in: ids } },
      include: {
        logo: { select: { url: true } },
        category: { select: { id: true, title: true, slug: true } },
        address: { select: { city: true } },
        location: { select: { lat: true, lng: true } },
      },
    });

    const businessMap = new Map(businesses.map((b) => [b.id, b]));

    // ---------------------------------------
    // 6. Map DTO
    // ---------------------------------------
    const cnData: BusinessCardDto[] = rows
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

    // ---------------------------------------
    // 7. Final response
    // ---------------------------------------
    return {
      data: [...cnData, ...externalRows],
      meta: {
        nextCursor,
        hasNextPage,
        totalCount: externalRows.length + rows.length,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }
}
