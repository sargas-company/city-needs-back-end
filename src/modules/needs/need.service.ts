import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  BusinessNeedResponseType,
  NeedOutcomeStatus,
  NeedStatus,
  NeedUrgency,
  OfferStatus,
  Prisma,
  UserRole,
} from '@prisma/client';
import { distanceKmSql, withinNearbyRadiusSql } from 'src/common/sql/geo-distance.sql';
import { decodeCursor, encodeCursor } from 'src/common/utils/cursor.util';
import { NotificationsService } from 'src/modules/notifications/notifications.service';
import { PrismaService } from 'src/prisma/prisma.service';

import { CreateNeedDto } from './dto/create-need.dto';
import { GetMyNeedsQueryDto } from './dto/get-my-needs-query.dto';
import { GetNearbyNeedsQueryDto } from './dto/get-nearby-needs-query.dto';
import {
  NearbyNeedListResponseDto,
  NeedFeedbackResponseDto,
  NeedListResponseDto,
  NeedResponseDto,
  NeedStatusChangeResponseDto,
} from './dto/need-response.dto';
import { SubmitNeedFeedbackDto } from './dto/submit-need-feedback.dto';
import { RecordBusinessNeedResponseDto } from './dto/record-business-need-response.dto';
import { NEED_ACTIVE_STATUSES, NEED_CANCELLABLE_STATUSES } from './need-status.constants';

import type { GeoPointSql } from 'src/common/sql/geo-distance.sql';
import type { PaginationCursor } from 'src/common/utils/cursor.util';

// ---------------------------------------------------------------------------
// Prisma select
// ---------------------------------------------------------------------------

const FEEDBACK_SELECT = {
  id: true,
  needId: true,
  userId: true,
  wasContacted: true,
  hiredBusiness: true,
  hiredBusinessId: true,
  stillNeedHelp: true,
  comments: true,
  outcomeStatus: true,
  createdAt: true,
} satisfies Prisma.NeedFeedbackSelect;

const CATEGORY_SELECT = {
  id: true,
  title: true,
  slug: true,
  description: true,
  imageUrl: true,
  bgColor: true,
  requiresVerification: true,
  gracePeriodHours: true,
} satisfies Prisma.CategorySelect;

const NEED_SELECT = {
  id: true,
  userId: true,
  categoryId: true,
  category: { select: CATEGORY_SELECT },
  description: true,
  price: true,
  urgency: true,
  lat: true,
  lng: true,
  status: true,
  expiresAt: true,
  selectedOfferId: true,
  matchedBusinessCount: true,
  feedbackPromptSentAt: true,
  feedback: { select: FEEDBACK_SELECT },
  createdAt: true,
  updatedAt: true,
  _count: { select: { offers: { where: { status: OfferStatus.ACTIVE } } } },
  businessResponses: {
    select: {
      id: true,
      businessId: true,
      business: { select: { id: true, name: true } },
      response: true,
      note: true,
      createdAt: true,
      updatedAt: true,
    },
    orderBy: { updatedAt: 'desc' },
  },
} satisfies Prisma.NeedSelect;

type NeedRow = Prisma.NeedGetPayload<{ select: typeof NEED_SELECT }>;

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

/** The need row in the nearby query, as a geo point. */
const NEED_POINT: GeoPointSql = { lat: Prisma.raw('n.lat'), lng: Prisma.raw('n.lng') };

@Injectable()
export class NeedService {
  private readonly logger = new Logger(NeedService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async createNeed(userId: string, dto: CreateNeedDto): Promise<NeedResponseDto> {
    const { categoryId, description, price, urgency, lat, lng } = dto;

    const hasLat = lat !== undefined;
    const hasLng = lng !== undefined;

    if (hasLat !== hasLng) {
      throw new BadRequestException('lat and lng must be provided together');
    }

    let resolvedLat: number;
    let resolvedLng: number;

    if (hasLat) {
      resolvedLat = lat!;
      resolvedLng = lng!;
    } else {
      const userLocation = await this.prisma.location.findUnique({
        where: { userId },
        select: { lat: true, lng: true },
      });

      if (!userLocation) {
        throw new BadRequestException(
          'Location is required. Provide lat/lng in the request or set your profile location first.',
        );
      }

      resolvedLat = userLocation.lat;
      resolvedLng = userLocation.lng;
    }

    const openCount = await this.prisma.need.count({
      where: { userId, status: { in: NEED_ACTIVE_STATUSES } },
    });

    if (openCount >= 5) {
      throw new BadRequestException('You cannot have more than 5 open needs at the same time');
    }

    try {
      const need = await this.prisma.need.create({
        data: {
          userId,
          categoryId,
          description,
          price: price ?? null,
          urgency: urgency ?? null,
          lat: resolvedLat,
          lng: resolvedLng,
          status: NeedStatus.OPEN,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
        select: NEED_SELECT,
      });

      void this.notificationsService
        .sendNeedCreatedNotification({
          needId: need.id,
          lat: resolvedLat,
          lng: resolvedLng,
          categoryId: need.categoryId,
        })
        .catch(() => {});

      return NeedService.toDto(need);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2003') {
        throw new BadRequestException('Invalid categoryId');
      }
      throw e;
    }
  }

  async getMyNeeds(userId: string, query: GetMyNeedsQueryDto): Promise<NeedListResponseDto> {
    const limit = Math.min(query.limit ?? 10, 50);

    const where: Prisma.NeedWhereInput = {
      userId,
      ...(query.status !== undefined && { status: { in: query.status } }),
    };

    let decoded: PaginationCursor | undefined;
    if (query.cursor !== undefined) {
      decoded = decodeCursor(query.cursor); // throws BadRequestException on invalid cursor/date
    }

    const items = await this.prisma.need.findMany({
      where,
      select: NEED_SELECT,
      take: limit + 1,
      ...(decoded !== undefined && {
        cursor: { createdAt_id: { createdAt: new Date(decoded.createdAt), id: decoded.id } },
        skip: 1,
      }),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });

    const hasNextPage = items.length > limit;
    const data = hasNextPage ? items.slice(0, limit) : items;
    const last = data.at(-1);
    const nextCursor =
      hasNextPage && last !== undefined ? encodeCursor(last.id, last.createdAt) : null;

    return {
      data: data.map((item) => NeedService.toDto(item)),
      meta: { nextCursor, hasNextPage },
    };
  }

  async getNeedById(userId: string, userRole: UserRole, needId: string): Promise<NeedResponseDto> {
    const need = await this.prisma.need.findUnique({
      where: { id: needId },
      select: NEED_SELECT,
    });

    if (userRole === UserRole.END_USER) {
      if (!need || need.userId !== userId) {
        throw new NotFoundException('Need not found');
      }
      return NeedService.toDto(need);
    }

    if (!need) {
      throw new NotFoundException('Need not found');
    }

    const business = await this.prisma.business.findUnique({
      where: { ownerUserId: userId },
      select: { id: true },
    });

    // BUSINESS_OWNER: visible if need is still active, or they have any offer on it
    if (!NEED_ACTIVE_STATUSES.includes(need.status)) {
      const hasOffer =
        business !== null &&
        (await this.prisma.offer.count({
          where: { needId, businessId: business.id },
        })) > 0;

      if (!hasOffer) {
        throw new NotFoundException('Need not found');
      }
    }

    let hasMyOffer = false;
    let myOfferId: string | null = null;
    let myResponse: BusinessNeedResponseType | null = null;

    if (business) {
      this.recordNeedView(needId, business.id);

      const [offer, response] = await Promise.all([
        this.prisma.offer.findFirst({
          where: { needId, businessId: business.id, status: OfferStatus.ACTIVE },
          select: { id: true },
        }),
        this.prisma.businessNeedResponse.findUnique({
          where: { needId_businessId: { needId, businessId: business.id } },
          select: { response: true },
        }),
      ]);

      if (offer) {
        hasMyOffer = true;
        myOfferId = offer.id;
      }
      if (response) {
        myResponse = response.response;
      }
    }

    return NeedService.toDto(need, { hasMyOffer, myOfferId, myResponse });
  }

  /**
   * Activity telemetry for the admin business-activity report: the unique index makes this
   * "how many distinct needs the business opened", not "how many times it tapped". Fire and
   * forget on purpose: telemetry must never delay or break the need response.
   */
  private recordNeedView(needId: string, businessId: string): void {
    void this.prisma.needView
      .upsert({
        where: { needId_businessId: { needId, businessId } },
        create: { needId, businessId },
        update: {},
      })
      .catch((error: unknown) => {
        this.logger.warn(
          `Failed to record need view (need ${needId}, business ${businessId}): ${String(error)}`,
        );
      });
  }

  async getNearbyNeeds(
    userId: string,
    query: GetNearbyNeedsQueryDto,
  ): Promise<NearbyNeedListResponseDto> {
    const business = await this.prisma.business.findUnique({
      where: { ownerUserId: userId },
      select: {
        id: true,
        categoryId: true,
        location: { select: { lat: true, lng: true } },
      },
    });

    if (!business) {
      throw new NotFoundException('Business not found');
    }

    if (!business.location) {
      throw new BadRequestException('Business location is not set');
    }

    const { lat, lng } = business.location;
    const { id: businessId, categoryId } = business;
    const businessPoint: GeoPointSql = { lat: Prisma.sql`${lat}`, lng: Prisma.sql`${lng}` };

    // [2] categoryId = NULL → comparison always false, bail early
    if (!categoryId) {
      throw new BadRequestException('Business category is not set');
    }

    const limit = Math.min(query.limit ?? 10, 50);

    let decoded: PaginationCursor | undefined;
    if (query.cursor !== undefined) {
      decoded = decodeCursor(query.cursor);
    }

    const cursorCondition = decoded
      ? Prisma.sql`AND (
          n."createdAt" < ${new Date(decoded.createdAt)}
          OR (n."createdAt" = ${new Date(decoded.createdAt)} AND n.id < ${decoded.id})
        )`
      : Prisma.empty;

    // Raw type: price is INT in PostgreSQL → number in Node via pg driver.
    // Using Number() cast to guard against bigint in edge cases.
    type NearbyNeedRow = {
      id: string;
      description: string;
      price: number | bigint | null;
      urgency: string | null;
      lat: number;
      lng: number;
      createdAt: Date;
      distance: number;
      offersCount: bigint;
      status: NeedStatus;
      userId: string;
      username: string | null;
      avatarId: string | null;
      avatarUrl: string | null;
      myOfferId: string | null;
      myResponse: BusinessNeedResponseType | null;
    };

    const rows = await this.prisma.$queryRaw<NearbyNeedRow[]>`
      SELECT
        n.id,
        n.description,
        n.price,
        n.urgency,
        n.lat,
        n.lng,
        n."createdAt",
        n.status,
        ${distanceKmSql(businessPoint, NEED_POINT)} AS distance,
        (
          SELECT COUNT(*) FROM offers o
          WHERE o."needId" = n.id AND o.status = ${OfferStatus.ACTIVE}
        ) AS "offersCount",
        (
          SELECT o.id FROM offers o
          WHERE o."needId" = n.id AND o."businessId" = ${businessId} AND o.status = ${OfferStatus.ACTIVE}
          LIMIT 1
        ) AS "myOfferId",
        (
          SELECT bnr.response FROM business_need_responses bnr
          WHERE bnr."needId" = n.id AND bnr."businessId" = ${businessId}
          LIMIT 1
        ) AS "myResponse",
        u.id AS "userId",
        u.username AS username,
        f.id AS "avatarId",
        f.url AS "avatarUrl"
      FROM needs n
      JOIN users u ON u.id = n."userId"
      LEFT JOIN files f ON f."userId" = n."userId"
      WHERE n.status IN (${Prisma.join(NEED_ACTIVE_STATUSES)})
        AND n."categoryId" = ${categoryId}
        AND n.lat IS NOT NULL
        AND n.lng IS NOT NULL
        AND (n."expiresAt" IS NULL OR n."expiresAt" > NOW())
        AND ${withinNearbyRadiusSql(businessPoint, NEED_POINT)}
        ${cursorCondition}
      ORDER BY n."createdAt" DESC, n.id DESC
      LIMIT ${limit + 1}
    `;

    const hasNextPage = rows.length > limit;
    const data = hasNextPage ? rows.slice(0, limit) : rows;
    const last = data.at(-1);
    const nextCursor =
      hasNextPage && last !== undefined ? encodeCursor(last.id, last.createdAt) : null;

    const category = await this.prisma.category.findUniqueOrThrow({
      where: { id: categoryId },
      select: CATEGORY_SELECT,
    });

    return {
      data: data.map((row) => ({
        id: row.id,
        description: row.description,
        price: row.price !== null ? Number(row.price) : null,
        urgency: row.urgency as NeedUrgency | null,
        lat: row.lat,
        lng: row.lng,
        status: row.status,
        createdAt: row.createdAt.toISOString(),
        distance: Number(row.distance),
        offersCount: Number(row.offersCount),
        myOfferId: row.myOfferId,
        hasMyOffer: row.myOfferId !== null,
        myResponse: row.myResponse ?? null,
        category,
        user: {
          id: row.userId,
          username: row.username,
          avatar:
            row.avatarId !== null && row.avatarUrl !== null
              ? { id: row.avatarId, url: row.avatarUrl }
              : null,
        },
      })),
      meta: { nextCursor, hasNextPage },
    };
  }

  async cancelNeed(userId: string, needId: string): Promise<NeedStatusChangeResponseDto> {
    const updatedAt = await this.prisma.$transaction(async (tx) => {
      const updatedAt = new Date();
      const result = await tx.need.updateMany({
        where: { id: needId, userId, status: { in: NEED_CANCELLABLE_STATUSES } },
        data: { status: NeedStatus.CANCELLED, updatedAt },
      });

      if (result.count === 0) {
        const need = await tx.need.findUnique({
          where: { id: needId },
          select: { userId: true, status: true, updatedAt: true },
        });

        if (!need || need.userId !== userId) {
          throw new NotFoundException('Need not found');
        }

        if (need.status === NeedStatus.CANCELLED) {
          return need.updatedAt; // already cancelled — idempotent
        }

        throw new BadRequestException(`Need cannot be cancelled: status is ${need.status}`);
      }

      await tx.offer.updateMany({
        where: { needId, status: OfferStatus.ACTIVE },
        data: { status: OfferStatus.REJECTED },
      });

      return updatedAt;
    });

    return { id: needId, status: NeedStatus.CANCELLED, updatedAt: updatedAt.toISOString() };
  }

  async submitFeedback(
    userId: string,
    needId: string,
    dto: SubmitNeedFeedbackDto,
  ): Promise<NeedFeedbackResponseDto> {
    const need = await this.prisma.need.findUnique({
      where: { id: needId },
      select: {
        id: true,
        userId: true,
        status: true,
        matchedBusinessCount: true,
        feedback: { select: { id: true } },
      },
    });

    if (!need) {
      throw new NotFoundException('Need not found');
    }

    if (need.userId !== userId) {
      throw new ForbiddenException('You do not have access to this need');
    }

    if (dto.hiredBusinessId) {
      const business = await this.prisma.business.findUnique({
        where: { id: dto.hiredBusinessId },
        select: { id: true },
      });
      if (!business) {
        throw new BadRequestException('Invalid hiredBusinessId');
      }
    }

    let outcomeStatus: NeedOutcomeStatus;
    if (dto.hiredBusiness && !dto.stillNeedHelp) {
      outcomeStatus = NeedOutcomeStatus.SOLVED;
    } else if (
      dto.wasContacted ||
      (need.matchedBusinessCount !== null && need.matchedBusinessCount > 0)
    ) {
      outcomeStatus = NeedOutcomeStatus.MATCHED_ONLY;
    } else if (need.matchedBusinessCount === 0) {
      outcomeStatus = NeedOutcomeStatus.NO_MATCH;
    } else {
      outcomeStatus = NeedOutcomeStatus.UNSOLVED;
    }

    const feedback = await this.prisma.needFeedback.upsert({
      where: { needId },
      create: {
        needId,
        userId,
        wasContacted: dto.wasContacted,
        hiredBusiness: dto.hiredBusiness,
        hiredBusinessId: dto.hiredBusiness ? (dto.hiredBusinessId ?? null) : null,
        stillNeedHelp: dto.stillNeedHelp,
        comments: dto.comments ?? null,
        outcomeStatus,
      },
      update: {
        wasContacted: dto.wasContacted,
        hiredBusiness: dto.hiredBusiness,
        hiredBusinessId: dto.hiredBusiness ? (dto.hiredBusinessId ?? null) : null,
        stillNeedHelp: dto.stillNeedHelp,
        comments: dto.comments ?? null,
        outcomeStatus,
      },
    });

    return {
      id: feedback.id,
      needId: feedback.needId,
      userId: feedback.userId,
      wasContacted: feedback.wasContacted,
      hiredBusiness: feedback.hiredBusiness,
      hiredBusinessId: feedback.hiredBusinessId,
      stillNeedHelp: feedback.stillNeedHelp,
      comments: feedback.comments,
      outcomeStatus: feedback.outcomeStatus,
      createdAt: feedback.createdAt.toISOString(),
    };
  }

  async completeNeed(userId: string, needId: string): Promise<NeedStatusChangeResponseDto> {
    const updatedAt = new Date();
    const result = await this.prisma.need.updateMany({
      where: { id: needId, userId, status: NeedStatus.IN_PROGRESS },
      data: { status: NeedStatus.COMPLETED, updatedAt },
    });

    // Offers are left alone: the accepted one is already ACCEPTED and the rest were REJECTED
    // when it was accepted, so there is nothing to transition here — hence no transaction.
    if (result.count === 0) {
      const need = await this.prisma.need.findUnique({
        where: { id: needId },
        select: { userId: true, status: true, updatedAt: true },
      });

      if (!need || need.userId !== userId) {
        throw new NotFoundException('Need not found');
      }

      if (need.status === NeedStatus.COMPLETED) {
        return {
          id: needId,
          status: NeedStatus.COMPLETED,
          updatedAt: need.updatedAt.toISOString(),
        }; // already completed — idempotent
      }

      throw new BadRequestException(`Need cannot be completed: status is ${need.status}`);
    }

    return { id: needId, status: NeedStatus.COMPLETED, updatedAt: updatedAt.toISOString() };
  }

  async recordBusinessResponse(
    userId: string,
    needId: string,
    dto: RecordBusinessNeedResponseDto,
  ): Promise<{ id: string; needId: string; businessId: string; response: BusinessNeedResponseType; note: string | null; updatedAt: string }> {
    const business = await this.prisma.business.findUnique({
      where: { ownerUserId: userId },
      select: { id: true },
    });

    if (!business) {
      throw new NotFoundException('Business not found');
    }

    const need = await this.prisma.need.findUnique({
      where: { id: needId },
      select: { id: true },
    });

    if (!need) {
      throw new NotFoundException('Need not found');
    }

    const recorded = await this.prisma.businessNeedResponse.upsert({
      where: {
        needId_businessId: { needId, businessId: business.id },
      },
      create: {
        needId,
        businessId: business.id,
        response: dto.response,
        note: dto.note,
      },
      update: {
        response: dto.response,
        note: dto.note,
      },
      select: {
        id: true,
        needId: true,
        businessId: true,
        response: true,
        note: true,
        updatedAt: true,
      },
    });

    return {
      ...recorded,
      updatedAt: recorded.updatedAt.toISOString(),
    };
  }

  private static toDto(
    need: NeedRow,
    extras: {
      hasMyOffer: boolean;
      myOfferId: string | null;
      myResponse?: BusinessNeedResponseType | null;
    } = {
      hasMyOffer: false,
      myOfferId: null,
      myResponse: null,
    },
  ): NeedResponseDto {
    const isFeedbackPending =
      !need.feedback && Date.now() - need.createdAt.getTime() >= 24 * 60 * 60 * 1000;

    let outcomeStatus: NeedOutcomeStatus = NeedOutcomeStatus.PENDING;
    if (need.feedback) {
      outcomeStatus = need.feedback.outcomeStatus;
    }

    return {
      id: need.id,
      userId: need.userId,
      categoryId: need.categoryId,
      category: need.category,
      description: need.description,
      price: need.price,
      urgency: need.urgency,
      lat: need.lat,
      lng: need.lng,
      status: need.status,
      selectedOfferId: need.selectedOfferId,
      offersCount: need._count.offers,
      hasMyOffer: extras.hasMyOffer,
      myOfferId: extras.myOfferId,
      myResponse: extras.myResponse ?? null,
      feedback: need.feedback
        ? {
            id: need.feedback.id,
            needId: need.feedback.needId,
            userId: need.feedback.userId,
            wasContacted: need.feedback.wasContacted,
            hiredBusiness: need.feedback.hiredBusiness,
            hiredBusinessId: need.feedback.hiredBusinessId,
            stillNeedHelp: need.feedback.stillNeedHelp,
            comments: need.feedback.comments,
            outcomeStatus: need.feedback.outcomeStatus,
            createdAt: need.feedback.createdAt.toISOString(),
          }
        : null,
      outcomeStatus,
      isFeedbackPending,
      expiresAt: need.expiresAt.toISOString(),
      createdAt: need.createdAt.toISOString(),
      updatedAt: need.updatedAt.toISOString(),
      businessResponses: need.businessResponses?.map((br) => ({
        id: br.id,
        businessId: br.businessId,
        businessName: br.business?.name,
        response: br.response,
        note: br.note,
        createdAt: br.createdAt.toISOString(),
        updatedAt: br.updatedAt.toISOString(),
      })) ?? [],
    };
  }
}
