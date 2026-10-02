import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { NeedStatus, OfferStatus, Prisma, UserRole } from '@prisma/client';
import { NotificationType } from '@prisma/client';
import { distanceBucketSql, distanceKmSql } from 'src/common/sql/geo-distance.sql';
import { decodeCursor, encodeCursor, PaginationCursor } from 'src/common/utils/cursor.util';
import { BILLING_GRACE_PERIOD_DAYS } from 'src/modules/billing/config/billing-grace-period.config';
import { buildIsPremiumSql } from 'src/modules/business/public/sql/fragments/is-premium.sql';
import {
  resolveNeedAvailability,
  toBusinessServiceArea,
} from 'src/modules/needs/need-availability';
import { NEED_ACTIVE_STATUSES } from 'src/modules/needs/need-status.constants';
import { NotificationsService } from 'src/modules/notifications/notifications.service';
import { PrismaService } from 'src/prisma/prisma.service';

import { CreateOfferDto } from './dto/create-offer.dto';
import { GetMyOffersQueryDto } from './dto/get-my-offers-query.dto';
import { GetOffersByNeedQueryDto } from './dto/get-offers-by-need-query.dto';
import {
  AcceptOfferResponseDto,
  CancelOfferResponseDto,
  OfferResponseDto,
  RejectOfferResponseDto,
} from './dto/offer-response.dto';
import { OfferWithBusinessDto, OfferWithBusinessListDto } from './dto/offer-with-business.dto';
import { OfferWithNeedDto, OfferWithNeedListDto } from './dto/offer-with-need.dto';
import { shouldLock } from '../../common/utils/launch-program.util';
import { LaunchProgramService } from '../launch-program/launch-program.service';

import type { GeoPointSql } from 'src/common/sql/geo-distance.sql';

// ---------------------------------------------------------------------------
// Prisma selects
// ---------------------------------------------------------------------------

const OFFER_SELECT = {
  id: true,
  needId: true,
  businessId: true,
  price: true,
  message: true,
  details: true,
  status: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.OfferSelect;

type OfferRow = Prisma.OfferGetPayload<{ select: typeof OFFER_SELECT }>;

const OFFER_WITH_NEED_SELECT = {
  id: true,
  price: true,
  message: true,
  details: true,
  status: true,
  createdAt: true,
  need: {
    select: {
      id: true,
      description: true,
      categoryId: true,
      category: { select: { id: true, title: true } },
      price: true,
      urgency: true,
      status: true,
    },
  },
} satisfies Prisma.OfferSelect;

// NOTE: resolves correctly after `prisma migrate dev`
type OfferWithNeedRow = Prisma.OfferGetPayload<{ select: typeof OFFER_WITH_NEED_SELECT }>;

// ---------------------------------------------------------------------------
// getOffersForNeed: premium-first, then nearest distance bucket, then price
// ---------------------------------------------------------------------------

/**
 * Upper bounds (km) of the distance buckets offers are ranked by. Anything past the
 * last one shares the final bucket, so a courier 600 km out never displaces a local
 * business, while two businesses in the same bucket are still ordered by price.
 */
const OFFER_DISTANCE_BUCKETS_KM = [10, 50, 200] as const;

const BUSINESS_LOCATION_POINT: GeoPointSql = {
  lat: Prisma.raw('bl.lat'),
  lng: Prisma.raw('bl.lng'),
};

type OfferForNeedRow = {
  id: string;
  price: number;
  message: string | null;
  details: string | null;
  status: OfferStatus;
  createdAt: Date;
  isPremium: boolean;
  distanceKm: number | null;
  distanceBucket: number;
  businessId: string;
  businessName: string;
  ratingAvg: number;
  ratingCount: number;
  logoId: string | null;
  logoUrl: string | null;
};

type OfferForNeedCursor = { isPremium: 0 | 1; distanceBucket: number; price: number; id: string };

function encodeOfferForNeedCursor(payload: OfferForNeedCursor): string {
  return Buffer.from(JSON.stringify(payload)).toString('base64');
}

function decodeOfferForNeedCursor(raw: string): OfferForNeedCursor {
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64').toString('utf-8')) as unknown as {
      isPremium: unknown;
      distanceBucket: unknown;
      price: unknown;
      id: unknown;
    };

    if (
      (parsed.isPremium !== 0 && parsed.isPremium !== 1) ||
      typeof parsed.distanceBucket !== 'number' ||
      typeof parsed.price !== 'number' ||
      typeof parsed.id !== 'string'
    ) {
      throw new Error('invalid shape');
    }

    return parsed as OfferForNeedCursor;
  } catch {
    throw new BadRequestException('Invalid pagination cursor');
  }
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

@Injectable()
export class OfferService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
    private readonly launchProgramService: LaunchProgramService,
  ) {}

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  // NOTE: Can be optimized later by caching businessId in the auth token (JWT / session).
  private async getBusinessIdOrThrow(userId: string): Promise<string> {
    const business = await this.prisma.business.findUnique({
      where: { ownerUserId: userId },
      select: { id: true },
    });

    if (!business) {
      throw new NotFoundException('Business not found for this user');
    }

    return business.id;
  }

  private static makeOfferCursor(decoded: PaginationCursor): Prisma.OfferWhereUniqueInput {
    return {
      createdAt_id: { createdAt: new Date(decoded.createdAt), id: decoded.id },
    } as unknown as Prisma.OfferWhereUniqueInput;
  }

  private static toDto(offer: OfferRow): OfferResponseDto {
    return {
      id: offer.id,
      needId: offer.needId,
      businessId: offer.businessId,
      price: offer.price,
      message: offer.message,
      details: offer.details,
      status: offer.status,
      createdAt: offer.createdAt.toISOString(),
      updatedAt: offer.updatedAt.toISOString(),
    };
  }

  // ---------------------------------------------------------------------------
  // Public methods
  // ---------------------------------------------------------------------------

  async createOffer(userId: string, dto: CreateOfferDto): Promise<OfferResponseDto> {
    const { needId, price, message, details } = dto;

    const businessId = await this.getBusinessIdOrThrow(userId);

    type NeedLock = { id: string; userId: string; status: NeedStatus };

    try {
      const cleanMessage = message?.trim();
      const cleanDetails = details?.trim();

      const offer = await this.prisma.$transaction(async (tx) => {
        const [need] = await tx.$queryRaw<NeedLock[]>`
          SELECT id, "userId", status FROM needs WHERE id = ${needId} FOR UPDATE
        `;

        if (!need) {
          throw new NotFoundException('Need not found');
        }

        // `userId` is the business owner (`getBusinessIdOrThrow` above), so this is the author of
        // the need answering their own need from Business Mode. Blocked outright rather than
        // flagged: an accepted self-offer would inflate `acceptedOffersCount`, the rating and the
        // activity report with data that is hard to unwind afterwards.
        if (need.userId === userId) {
          throw new ForbiddenException('You cannot respond to your own need');
        }

        if (!NEED_ACTIVE_STATUSES.includes(need.status)) {
          throw new BadRequestException('Cannot submit offer: need is not open');
        }

        // The same verdict the need screen shows, enforced here too: the app disables the offer
        // button on an unavailable need, but a screen opened before the business shrank its
        // radius or dropped a service, an older app build, or a direct API call would otherwise
        // still get the offer in. Read inside the transaction, after the lock on the need.
        const business = await tx.business.findUniqueOrThrow({
          where: { id: businessId },
          select: {
            id: true,
            categoriesChangedAt: true,
            serviceAreaType: true,
            serviceRadiusKm: true,
            location: { select: { lat: true, lng: true } },
          },
        });
        const verdict = (
          await resolveNeedAvailability(tx, toBusinessServiceArea(business), [needId])
        ).get(needId);

        if (verdict && !verdict.availability.isAvailable) {
          throw new ForbiddenException({
            errorCode: 'NEED_UNAVAILABLE',
            reason: verdict.availability.reason,
            message: verdict.availability.message,
          });
        }

        const created = await tx.offer.create({
          data: {
            needId,
            businessId,
            price,
            message: cleanMessage ? cleanMessage : null,
            details: cleanDetails ? cleanDetails : null,
            status: OfferStatus.ACTIVE,
          },
          select: OFFER_SELECT,
        });

        // First offer moves the need forward; later offers find the guard already closed and
        // leave the row (and its `updatedAt`) alone. `updateMany` rather than `update` because
        // that miss is the normal case for a second offer: `update` would throw P2025 and roll
        // the whole transaction back, losing the offer we just created.
        await tx.need.updateMany({
          where: { id: needId, status: { in: [NeedStatus.OPEN, NeedStatus.MATCHED] } },
          data: { status: NeedStatus.BUSINESS_RESPONDED },
        });

        void this.notificationsService
          .sendToUser({
            userId: need.userId,
            type: NotificationType.OFFER_CREATED,
            data: { offerId: created.id, needId },
          })
          .catch(() => {});

        return created;
      });

      return OfferService.toDto(offer);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError) {
        if (e.code === 'P2002') {
          throw new ConflictException('You already have an active offer for this need');
        }
        if (e.code === 'P2003') {
          throw new BadRequestException('Invalid needId');
        }
      }
      throw e;
    }
  }

  async getOffersForNeed(
    userId: string,
    needId: string,
    query: GetOffersByNeedQueryDto,
  ): Promise<OfferWithBusinessListDto> {
    const need = await this.prisma.need.findUnique({
      where: { id: needId },
      select: { userId: true, lat: true, lng: true },
    });

    if (!need) {
      throw new NotFoundException('Need not found');
    }

    if (need.userId !== userId) {
      throw new ForbiddenException('You do not have access to this need');
    }

    const limit = Math.min(query.limit ?? 10, 50);

    let decoded: OfferForNeedCursor | undefined;
    if (query.cursor !== undefined) {
      decoded = decodeOfferForNeedCursor(query.cursor);
    }

    const isPremiumExpr = buildIsPremiumSql('b', BILLING_GRACE_PERIOD_DAYS);

    const needPoint: GeoPointSql = { lat: Prisma.sql`${need.lat}`, lng: Prisma.sql`${need.lng}` };
    // Reported only when there is a point to measure from: without one the distance
    // expression clamps to the antipode rather than to NULL, which would read as a
    // real 20 000 km in the client.
    const distanceExpr = distanceKmSql(needPoint, BUSINESS_LOCATION_POINT);
    const distanceBucketExpr = distanceBucketSql(
      needPoint,
      BUSINESS_LOCATION_POINT,
      OFFER_DISTANCE_BUCKETS_KM,
    );

    // Keyset pagination over the full sort key (premium, bucket, price, id): compared
    // lexicographically, each level in the same direction as its ORDER BY clause.
    const cursorCondition = decoded
      ? Prisma.sql`
          AND (
            ${isPremiumExpr}::int < ${decoded.isPremium}
            OR (
              ${isPremiumExpr}::int = ${decoded.isPremium}
              AND (
                ${distanceBucketExpr} > ${decoded.distanceBucket}
                OR (
                  ${distanceBucketExpr} = ${decoded.distanceBucket}
                  AND (
                    o.price > ${decoded.price}
                    OR (o.price = ${decoded.price} AND o.id < ${decoded.id})
                  )
                )
              )
            )
          )
        `
      : Prisma.empty;

    // Counted with the same filter as the list, so the client's "Offers Received (N)" matches
    // the cards it can page through. Served by the [needId, status] index.
    const countPromise = this.prisma.offer.count({
      where: { needId, ...(query.status !== undefined && { status: query.status }) },
    });

    const itemsPromise = this.prisma.$queryRaw<OfferForNeedRow[]>`
      SELECT
        o.id,
        o.price,
        o.message,
        o.details,
        o.status,
        o."createdAt",
        ${isPremiumExpr} AS "isPremium",
        CASE WHEN bl.id IS NULL THEN NULL ELSE ${distanceExpr} END AS "distanceKm",
        ${distanceBucketExpr} AS "distanceBucket",
        b.id AS "businessId",
        b.name AS "businessName",
        b."ratingAvg",
        b."ratingCount",
        f.id AS "logoId",
        f.url AS "logoUrl"
      FROM offers o
      JOIN businesses b ON b.id = o."businessId"
      LEFT JOIN locations bl ON bl."businessId" = b.id
      LEFT JOIN files f ON f.id = b.logo
      WHERE o."needId" = ${needId}
        ${query.status !== undefined ? Prisma.sql`AND o.status = ${query.status}::"OfferStatus"` : Prisma.empty}
        ${cursorCondition}
      ORDER BY
        ${isPremiumExpr} DESC,
        ${distanceBucketExpr} ASC,
        o.price ASC,
        o.id DESC
      LIMIT ${limit + 1}
    `;

    const [items, totalCount] = await Promise.all([itemsPromise, countPromise]);

    const hasNextPage = items.length > limit;
    const data = hasNextPage ? items.slice(0, limit) : items;
    const last = data.at(-1);
    const nextCursor =
      hasNextPage && last !== undefined
        ? encodeOfferForNeedCursor({
            isPremium: last.isPremium ? 1 : 0,
            distanceBucket: Number(last.distanceBucket),
            price: last.price,
            id: last.id,
          })
        : null;

    return {
      data: data.map(
        (o): OfferWithBusinessDto => ({
          id: o.id,
          price: o.price,
          message: o.message,
          details: o.details,
          status: o.status,
          createdAt: o.createdAt.toISOString(),
          distanceKm: o.distanceKm !== null ? Number(o.distanceKm) : null,
          business: {
            id: o.businessId,
            name: o.businessName,
            ratingAvg: o.ratingAvg ?? null,
            ratingCount: o.ratingCount,
            logo: o.logoId !== null && o.logoUrl !== null ? { id: o.logoId, url: o.logoUrl } : null,
          },
        }),
      ),
      meta: { nextCursor, hasNextPage, totalCount },
    };
  }

  async getMyOffers(userId: string, query: GetMyOffersQueryDto): Promise<OfferWithNeedListDto> {
    const businessId = await this.getBusinessIdOrThrow(userId);

    const limit = Math.min(query.limit ?? 10, 50);

    const where: Prisma.OfferWhereInput = {
      businessId,
      ...(query.status !== undefined && { status: query.status }),
    };

    let decoded: PaginationCursor | undefined;
    if (query.cursor !== undefined) {
      decoded = decodeCursor(query.cursor);
    }

    // Cast is safe: OFFER_WITH_NEED_SELECT defines the exact shape.
    // OfferCursor and OfferWithNeedRow resolve correctly after `prisma migrate dev`.
    const items = (await this.prisma.offer.findMany({
      where,
      select: OFFER_WITH_NEED_SELECT,
      take: limit + 1,
      ...(decoded !== undefined && {
        cursor: OfferService.makeOfferCursor(decoded),
        skip: 1,
      }),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    })) as OfferWithNeedRow[];

    const hasNextPage = items.length > limit;
    const data = hasNextPage ? items.slice(0, limit) : items;
    const last = data.at(-1);
    const nextCursor =
      hasNextPage && last !== undefined ? encodeCursor(last.id, last.createdAt) : null;

    return {
      data: data.map(
        (o): OfferWithNeedDto => ({
          id: o.id,
          price: o.price,
          message: o.message,
          details: o.details,
          status: o.status,
          createdAt: o.createdAt.toISOString(),
          need: {
            id: o.need.id,
            description: o.need.description,
            categoryId: o.need.categoryId,
            category: o.need.category,
            price: o.need.price,
            urgency: o.need.urgency,
            status: o.need.status,
          },
        }),
      ),
      meta: { nextCursor, hasNextPage },
    };
  }

  async getOfferById(
    userId: string,
    userRole: UserRole,
    offerId: string,
  ): Promise<OfferResponseDto> {
    const offer = await this.prisma.offer.findUnique({
      where: { id: offerId },
      select: {
        ...OFFER_SELECT,
        need: { select: { userId: true } },
        business: { select: { ownerUserId: true } },
      },
    });

    if (!offer) {
      throw new NotFoundException('Offer not found');
    }

    if (userRole === UserRole.END_USER) {
      if (offer.need.userId !== userId) {
        throw new NotFoundException('Need not found');
      }
    } else {
      // BUSINESS_OWNER
      if (offer.business?.ownerUserId !== userId) {
        throw new ForbiddenException('You do not have access to this offer');
      }
    }

    return OfferService.toDto(offer);
  }

  async rejectOffer(userId: string, offerId: string): Promise<RejectOfferResponseDto> {
    const updatedAt = await this.prisma.$transaction(async (tx) => {
      const updatedAt = new Date();
      const result = await tx.offer.updateMany({
        where: { id: offerId, status: OfferStatus.ACTIVE, need: { userId } },
        data: { status: OfferStatus.REJECTED, updatedAt },
      });

      if (result.count === 0) {
        const offer = await tx.offer.findUnique({
          where: { id: offerId },
          select: { status: true, need: { select: { userId: true } }, updatedAt: true },
        });

        if (!offer || offer.need.userId !== userId) {
          throw new NotFoundException('Offer not found');
        }

        if (offer.status === OfferStatus.REJECTED) {
          return offer.updatedAt; // already rejected — idempotent
        }

        throw new BadRequestException(`Offer cannot be rejected: status is ${offer.status}`);
      }

      return updatedAt;
    });

    return { id: offerId, status: OfferStatus.REJECTED, updatedAt: updatedAt.toISOString() };
  }

  async cancelOffer(userId: string, offerId: string): Promise<CancelOfferResponseDto> {
    const businessId = await this.getBusinessIdOrThrow(userId);

    const updatedAt = await this.prisma.$transaction(async (tx) => {
      const updatedAt = new Date();
      const result = await tx.offer.updateMany({
        where: { id: offerId, businessId, status: OfferStatus.ACTIVE },
        data: { status: OfferStatus.CANCELLED, updatedAt },
      });

      if (result.count === 0) {
        const offer = await tx.offer.findUnique({
          where: { id: offerId },
          select: { businessId: true, status: true, updatedAt: true },
        });

        if (!offer || offer.businessId !== businessId) {
          throw new NotFoundException('Offer not found');
        }

        if (offer.status === OfferStatus.CANCELLED) {
          return offer.updatedAt; // already cancelled — idempotent
        }

        throw new BadRequestException(`Offer cannot be cancelled: status is ${offer.status}`);
      }

      return updatedAt;
    });

    return { id: offerId, status: OfferStatus.CANCELLED, updatedAt: updatedAt.toISOString() };
  }

  async acceptOffer(userId: string, offerId: string): Promise<AcceptOfferResponseDto> {
    // NOTE:
    // Row-level locking (SELECT FOR UPDATE) ensures that concurrent accept requests
    // on the same need are serialized.
    // Combined with the partial unique index (only one ACCEPTED per need),
    // this prevents double-accept race conditions.

    // Raw types for SELECT FOR UPDATE results.
    // $queryRaw returns plain pg driver values, not TypeScript enums — the annotations below
    // are a convenience. Comparisons still work because OfferStatus/NeedStatus are string enums.
    type OfferLock = { id: string; needId: string; status: string };
    type NeedLock = { id: string; userId: string; status: NeedStatus };

    try {
      const { result, offeredBusiness } = await this.prisma.$transaction(async (tx) => {
        // Lock offer row first to serialise concurrent accept requests on the same offer.
        const [offer] = await tx.$queryRaw<OfferLock[]>`
          SELECT id, "needId", status FROM offers WHERE id = ${offerId} FOR UPDATE
        `;

        if (!offer) {
          throw new NotFoundException('Offer not found');
        }

        // Lock need row to prevent concurrent status changes on the same need.
        const [need] = await tx.$queryRaw<NeedLock[]>`
          SELECT id, "userId", status FROM needs WHERE id = ${offer.needId} FOR UPDATE
        `;

        if (!need) {
          // Defensive: offer.needId references a non-existent need — data integrity issue.
          throw new NotFoundException('Need not found');
        }

        if (need.userId !== userId) {
          throw new ForbiddenException('You do not have access to this need');
        }

        if (!NEED_ACTIVE_STATUSES.includes(need.status)) {
          throw new BadRequestException('Need is not open');
        }

        if (offer.status !== OfferStatus.ACTIVE) {
          throw new BadRequestException('Offer is not active');
        }

        // Update need first — if offer update fails, need stays OPEN (recoverable).
        // Reverse order would leave offer ACCEPTED with need still OPEN (unrecoverable).
        // One timestamp for both columns: they record the same event from two angles, and a
        // drift between them would show up as a need that left the feed at one moment and
        // became unreachable at another.
        const acceptedAt = new Date();

        await tx.need.update({
          where: { id: need.id },
          data: {
            status: NeedStatus.IN_PROGRESS,
            selectedOfferId: offerId,
            // Base for the auto-complete sweep in the expiration processor.
            inProgressAt: acceptedAt,
            // Accepting an offer takes the need out of the active statuses, so this is a close
            // like any other -- it keeps `closedAt IS NULL` meaning exactly "still reachable".
            // A later cancel or complete stamps it again, but the report takes the earliest of
            // closedAt and inProgressAt, so the window cannot widen.
            closedAt: acceptedAt,
          },
        });

        // Reject all other ACTIVE offers for this need so business owners know they lost,
        // and the partial unique index per (needId, businessId) is freed for future use.
        await tx.offer.updateMany({
          where: { needId: need.id, status: OfferStatus.ACTIVE, id: { not: offerId } },
          data: { status: OfferStatus.REJECTED },
        });

        const accepted = await tx.offer.update({
          where: { id: offerId },
          data: { status: OfferStatus.ACCEPTED },
          select: { id: true, status: true, businessId: true },
        });

        await tx.business.update({
          where: { id: accepted.businessId },
          data: { acceptedOffersCount: { increment: 1 } },
        });

        const business = await tx.business.findUnique({
          where: { id: accepted.businessId },
        });

        return {
          result: { ...accepted, needId: need.id, needStatus: NeedStatus.IN_PROGRESS },
          offeredBusiness: business ?? null,
        };
      });

      if (offeredBusiness) {
        void this.notificationsService
          .sendToUser({
            userId: offeredBusiness.ownerUserId,
            type: NotificationType.OFFER_ACCEPTED,
          })
          .catch(() => {});
      }

      const launchProgramSettings = await this.launchProgramService.getSettings();
      const currentDate = new Date();
      if (offeredBusiness) {
        const shouldBusinessLock = shouldLock(offeredBusiness, launchProgramSettings, currentDate);
        if (shouldBusinessLock) {
          const isBusinessLocked = await this.launchProgramService.lockBusiness(result.businessId);
          if (isBusinessLocked) {
            if (offeredBusiness) {
              void this.notificationsService
                .sendToUser({
                  userId: offeredBusiness.ownerUserId,
                  type: NotificationType.BUSINESS_TRIAL_EXPIRED,
                })
                .catch(() => {});
            }
          }
        }
      }

      return result;
    } catch (e) {
      // Safety net: DB partial unique index fires if two transactions race past the FOR UPDATE.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('This need already has an accepted offer');
      }
      // Defensive: catch PostgreSQL deadlock detection.
      if (e instanceof Error && 'code' in e && (e as { code: string }).code === '40P01') {
        throw new ConflictException('Request conflict, please try again');
      }
      throw e;
    }
  }
}
