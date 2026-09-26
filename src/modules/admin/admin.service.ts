import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  BillingSubscriptionStatus,
  BusinessStatus,
  BusinessVerificationStatus,
  LaunchProgramStatus,
  BusinessVideoVerificationStatus,
  NeedAdminAction,
  NotificationType,
  NeedOutcomeStatus,
  NeedNotificationStatus,
  NeedStatus,
  OfferStatus,
  Prisma,
  VideoProcessingStatus,
} from '@prisma/client';
import { SUPPORTED_CITIES } from 'src/common/config/cities.config';
import { PrismaService } from 'src/prisma/prisma.service';

import { decodeAdminCursor } from './cursor/decode-admin-cursor';
import { decodeNeedNotificationCursor } from './cursor/decode-need-notification-cursor';
import { encodeAdminCursor } from './cursor/encode-admin-cursor';
import { encodeNeedNotificationCursor } from './cursor/encode-need-notification-cursor';
import { ActivateBusinessResponseDto } from './dto/activate-business-response.dto';
import { AdminBusinessActivityItemDto } from './dto/admin-business-activity-item.dto';
import { AdminBusinessActivityResponseDto } from './dto/admin-business-activity-response.dto';
import { AdminBusinessDetailDto } from './dto/admin-business-detail.dto';
import { AdminBusinessListItemDto } from './dto/admin-business-list-item.dto';
import { AdminBusinessVideoActionResponseDto } from './dto/admin-business-video-action-response.dto';
import { AdminBusinessesResponseDto } from './dto/admin-businesses-response.dto';
import { UpdateBusinessContactDetailsDto } from './dto/update-business-contact-details.dto';
import { AdminNeedActionResponseDto } from './dto/admin-need-action-response.dto';
import {
  AdminNeedAuditLogItemDto,
  AdminNeedAuditLogResponseDto,
} from './dto/admin-need-audit-log.dto';
import { AdminNeedDetailDto } from './dto/admin-need-detail.dto';
import { AdminNeedListItemDto } from './dto/admin-need-list-item.dto';
import { AdminNeedNotificationStatsDto } from './dto/admin-need-notification-stats.dto';
import { AdminNeedNotificationsResponseDto } from './dto/admin-need-notifications-response.dto';
import { AdminNeedsResponseDto } from './dto/admin-needs-response.dto';
import {
  AdminStatisticsSummaryDto,
  BusinessByCategoryDto,
  CategoryBreakdownItemDto,
  StatusBreakdownItemDto,
  TimelinePointDto,
} from './dto/admin-statistics-summary.dto';
import { AdminVerificationDetailDto } from './dto/admin-verification-detail.dto';
import { AdminVerificationsResponseDto } from './dto/admin-verifications-response.dto';
import { ChangeBusinessCategoriesDto } from './dto/change-business-categories.dto';
import { DeactivateBusinessResponseDto } from './dto/deactivate-business-response.dto';
import {
  GetAdminBusinessActivityQueryDto,
  NEVER_ACTIVE,
} from './dto/get-admin-business-activity-query.dto';
import { GetAdminBusinessesQueryDto } from './dto/get-admin-businesses-query.dto';
import { GetAdminNeedNotificationsQueryDto } from './dto/get-admin-need-notifications-query.dto';
import { GetAdminNeedsQueryDto } from './dto/get-admin-needs-query.dto';
import {
  AdminStatisticsDatePreset,
  GetAdminStatisticsQueryDto,
} from './dto/get-admin-statistics-query.dto';
import { GetAdminVerificationsQueryDto } from './dto/get-admin-verifications-query.dto';
import { buildProfileCompletionSql } from './sql/business-profile-completion.sql';
import { buildNeedReceivedInCategorySql } from './sql/needs-received-in-category.sql';
import { BILLING_GRACE_PERIOD_DAYS } from '../billing/config/billing-grace-period.config';
import {
  changeBusinessCategories,
  resolveRequestedCategories,
} from '../business/change-business-categories';
import { REALTORS_CATEGORY_SLUG } from '../categories/categories.constants';
import { LaunchProgramService } from '../launch-program/launch-program.service';
import { NotificationsService } from '../notifications/notifications.service';

import type { NeedsReceivedBusinessSql } from './sql/needs-received-in-category.sql';

/**
 * Shape of one raw row returned by the business activity query.
 *
 * Postgres `COUNT(*)` arrives as `bigint`, which Prisma surfaces as `BigInt` —
 * every counter is narrowed to `number` when mapping to the DTO.
 */
interface AdminBusinessActivityRow {
  id: string;
  name: string;
  city: string | null;
  categoryId: string;
  categoryTitle: string;
  createdAt: Date;
  lastActiveAt: Date | null;
  launchProgramStatus: LaunchProgramStatus;
  profileCompletion: number;
  needsReceived: bigint;
  needsOpened: bigint;
  offersSubmitted: bigint;
  contactsInitiated: bigint;
  bookings: bigint;
  reels: bigint;
  billingStatus: BillingSubscriptionStatus | null;
  isInGracePeriod: boolean;
}

/** The activity report's `page` CTE row, as the category half of `needsReceived` reads it. */
const PAGE_BUSINESS: NeedsReceivedBusinessSql = {
  id: Prisma.raw('p.id'),
  createdAt: Prisma.raw('p."createdAt"'),
  categoryId: Prisma.raw('p."categoryId"'),
  primaryCategorySince: Prisma.raw('p."primaryCategorySince"'),
  point: { lat: Prisma.raw('p.lat'), lng: Prisma.raw('p.lng') },
  serviceArea: {
    type: Prisma.raw('p."serviceAreaType"'),
    radiusKm: Prisma.raw('p."serviceRadiusKm"'),
  },
};

/**
 * Shared by the needs list and the single-need card so both render the same columns from the same
 * shape — the card only adds fields on top.
 */
const ADMIN_NEED_LIST_SELECT = {
  id: true,
  description: true,
  status: true,
  createdAt: true,
  price: true,
  urgency: true,
  lat: true,
  lng: true,
  expiresAt: true,
  matchedBusinessCount: true,
  noMatchReason: true,
  matchRadiusKm: true,
  matchedAt: true,
  category: { select: { id: true, title: true } },
  user: {
    select: {
      id: true,
      username: true,
      email: true,
      phone: true,
      address: { select: { city: true } },
    },
  },
  feedback: {
    select: {
      id: true,
      wasContacted: true,
      hiredBusiness: true,
      hiredBusinessId: true,
      stillNeedHelp: true,
      comments: true,
      outcomeStatus: true,
      createdAt: true,
      hiredBusinessRel: { select: { name: true } },
    },
  },
} satisfies Prisma.NeedSelect;

/**
 * A need matches the businesses of one category whose service area covers it — dozens in
 * practice — so a page this size usually swallows the whole log in one request.
 */
const ADMIN_NEED_NOTIFICATIONS_DEFAULT_LIMIT = 50;

/**
 * The delivery statuses in the order `orderBy: { status: 'desc' }` returns them.
 *
 * Prisma generates the enum object in schema declaration order, which is the Postgres enum's own
 * order and therefore the one it sorts by; reversing it gives the descending sequence, `FAILED`
 * first. Derived rather than hand-written so a status added to the schema stays in step here.
 */
const NEED_NOTIFICATION_STATUSES_DESC = Object.values(NeedNotificationStatus).reverse();

/**
 * The statuses that sort strictly after `status` — the `<` half of a keyset comparison, spelled
 * out as a set.
 *
 * Prisma has no `lt`/`gt` for enum fields (only `equals`/`in`/`notIn`/`not`), so the comparison
 * cannot be expressed directly. With five members enumerating the tail is both exact and cheap.
 */
function statusesBelow(status: NeedNotificationStatus): NeedNotificationStatus[] {
  return NEED_NOTIFICATION_STATUSES_DESC.slice(NEED_NOTIFICATION_STATUSES_DESC.indexOf(status) + 1);
}

/** Statuses from which an admin may force-close or cancel a need. */
const ADMIN_CLOSEABLE_STATUSES: NeedStatus[] = [
  NeedStatus.OPEN,
  NeedStatus.MATCHED,
  NeedStatus.BUSINESS_RESPONDED,
  NeedStatus.IN_PROGRESS,
];

/** Statuses that are considered terminal — the need is done, so only archival makes sense. */
const ADMIN_ARCHIVEABLE_STATUSES: NeedStatus[] = [
  NeedStatus.COMPLETED,
  NeedStatus.CANCELLED,
  NeedStatus.EXPIRED,
];

/** Statuses where matching can usefully be re-run. */
const ADMIN_REMATCHABLE_STATUSES: NeedStatus[] = [NeedStatus.OPEN, NeedStatus.MATCHED];

@Injectable()
export class AdminService {
  private readonly logger = new Logger(AdminService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly launchProgramService: LaunchProgramService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async getBusinesses(query: GetAdminBusinessesQueryDto): Promise<AdminBusinessesResponseDto> {
    const limit = query.limit ?? 20;

    // Build WHERE clause
    const where: Prisma.BusinessWhereInput = {
      ...(query.status && { status: query.status }),
      ...(query.categoryId && { categoryId: query.categoryId }),
      ...(query.search && {
        name: {
          contains: query.search,
          mode: 'insensitive',
        },
      }),
      ...(query.city && {
        address: {
          city: query.city,
        },
      }),
    };

    // Decode cursor if provided
    let cursorCondition: Prisma.BusinessWhereInput = {};
    if (query.cursor) {
      const decoded = decodeAdminCursor(query.cursor);
      cursorCondition = {
        OR: [
          {
            createdAt: {
              lt: new Date(decoded.createdAt),
            },
          },
          {
            createdAt: new Date(decoded.createdAt),
            id: {
              lt: decoded.id,
            },
          },
        ],
      };
    }

    // Fetch items (limit + 1 to check hasNextPage)
    const businesses = await this.prisma.business.findMany({
      where: {
        AND: [where, cursorCondition],
      },
      take: limit + 1,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: {
        category: {
          select: {
            id: true,
            title: true,
            slug: true,
          },
        },
        address: {
          select: {
            countryCode: true,
            city: true,
            state: true,
            addressLine1: true,
            addressLine2: true,
            zip: true,
          },
        },
        logo: {
          select: {
            id: true,
            url: true,
            type: true,
            mimeType: true,
            sizeBytes: true,
            originalName: true,
          },
        },
        owner: {
          select: {
            id: true,
            email: true,
            username: true,
            phone: true,
          },
        },
        businessVideo: {
          select: {
            id: true,
            processingStatus: true,
            processedUrl: true,
            thumbnailUrl: true,
            durationSeconds: true,
            width: true,
            height: true,
            status: true,
          },
        },
      },
    });

    const hasNextPage = businesses.length > limit;
    const items = hasNextPage ? businesses.slice(0, limit) : businesses;

    // Encode next cursor
    let nextCursor: string | null = null;
    if (hasNextPage && items.length > 0) {
      const lastItem = items[items.length - 1];
      nextCursor = encodeAdminCursor({
        createdAt: lastItem.createdAt.toISOString(),
        id: lastItem.id,
      });
    }

    // Map to DTO
    const mapped: AdminBusinessListItemDto[] = items.map((b) => ({
      id: b.id,
      name: b.name,
      phone: b.phone,
      preferredContactMethod: b.preferredContactMethod ?? 'CALL',
      status: b.status,
      createdAt: b.createdAt.toISOString(),
      serviceAreaType: b.serviceAreaType,
      serviceRadiusKm: b.serviceRadiusKm,
      acceptsLongDistance: b.acceptsLongDistance,
      category: b.category,
      address: b.address,
      logo: b.logo,
      owner: {
        id: b.owner.id,
        email: b.owner.email,
        username: b.owner.username,
        phone: b.owner.phone,
      },
      video: b.businessVideo ?? null,
    }));

    return {
      items: mapped,
      meta: {
        nextCursor,
        hasNextPage,
      },
    };
  }

  /**
   * Business activity report.
   *
   * One raw query: the page of businesses is selected first (filters + cursor +
   * LIMIT n+1), and the nine activity aggregates are computed only for that page
   * through correlated subqueries — never over the whole tables.
   */
  async getBusinessActivity(
    query: GetAdminBusinessActivityQueryDto,
  ): Promise<AdminBusinessActivityResponseDto> {
    const limit = query.limit ?? 20;

    const searchPattern = query.search ? `%${query.search}%` : null;
    const city = query.city ?? null;
    const categoryId = query.categoryId ?? null;
    const supportedCities = SUPPORTED_CITIES;
    const status = query.status ?? null;
    // `inactiveDays` is either a day count or the `never` literal; they map to
    // two different SQL predicates, so split them here.
    const neverActive = query.inactiveDays === NEVER_ACTIVE;
    const inactiveDays = typeof query.inactiveDays === 'number' ? query.inactiveDays : null;

    const cursor = query.cursor ? decodeAdminCursor(query.cursor) : null;
    const cursorCreatedAt = cursor?.createdAt ?? null;
    const cursorId = cursor?.id ?? null;

    // `p` is the alias of the page CTE, which carries the raw `businesses` columns
    // the checklist reads (id, logo, description, phone, email).
    const profileCompletion = Prisma.raw(buildProfileCompletionSql('p'));

    const rows = await this.prisma.$queryRaw<AdminBusinessActivityRow[]>`
      WITH page AS (
        SELECT
          b.id,
          b.name,
          b."createdAt",
          b."ownerUserId",
          b."launchProgramStatus",
          b.logo,
          b.description,
          b.phone,
          b.email,
          a.city AS city,
          c.id AS "categoryId",
          c.title AS "categoryTitle",
          u."lastActiveAt",
          loc.lat AS lat,
          loc.lng AS lng,
          b."serviceAreaType",
          b."serviceRadiusKm",
          b."primaryCategorySince"
        FROM businesses b
        JOIN users u ON u.id = b."ownerUserId"
        JOIN categories c ON c.id = b."categoryId"
        LEFT JOIN addresses a ON a."businessId" = b.id
        LEFT JOIN locations loc ON loc."businessId" = b.id
        WHERE (${searchPattern}::text IS NULL OR b.name ILIKE ${searchPattern}::text)
          AND (
            (${city}::text IS NOT NULL AND a.city = ${city}::text)
            OR (${city}::text IS NULL AND a.city = ANY(${supportedCities}::text[]))
          )
          AND (${categoryId}::text IS NULL OR b."categoryId" = ${categoryId}::text)
          AND (${status}::text IS NULL OR b.status::text = ${status}::text)
          -- Owners who never logged in are NOT part of a day-count bucket: the
          -- comparison below is NULL for them, so they drop out. They are only
          -- reachable through inactiveDays=never.
          AND (
            ${inactiveDays}::int IS NULL
            OR u."lastActiveAt"
                 < (NOW() AT TIME ZONE 'UTC') - make_interval(days => ${inactiveDays}::int)
          )
          AND (${neverActive}::boolean IS NOT TRUE OR u."lastActiveAt" IS NULL)
          AND (
            ${cursorCreatedAt}::timestamp IS NULL
            OR (b."createdAt", b.id) < (${cursorCreatedAt}::timestamp, ${cursorId}::text)
          )
        ORDER BY b."createdAt" DESC, b.id DESC
        LIMIT ${limit + 1}
      )

      SELECT
        p.id,
        p.name,
        p.city,
        p."categoryId",
        p."categoryTitle",
        p."createdAt",
        p."lastActiveAt",
        p."launchProgramStatus",

        ${profileCompletion} AS "profileCompletion",

        -- Recomputed from needs rather than counted off the
        -- NEED_CREATED_NEARBY notifications: those rows only exist for needs
        -- created while the business was already registered and ACTIVE, so a
        -- freshly approved business showed 0 here while its marketplace was
        -- already listing needs. Same category + service area as the
        -- marketplace runs (NeedService.getNearbyNeeds), minus the
        -- status/expiresAt filters -- this column is cumulative, not "visible
        -- right now". The three matching sites agree because they share
        -- withinServiceAreaSql(), not because they read one global constant.
        --
        -- The one deliberate difference from those two: they ask whether a need
        -- is in the business's area *now*, this asks whether it ever was while
        -- the need was alive. A business that shrinks its radius stops matching
        -- new needs without erasing the ones it really did receive last month.
        -- Read off the businesses row directly, this column rewrote its own
        -- history whenever an owner touched the setting.
        --
        -- The category half -- the primary category and the service area the need fell in
        -- while it was alive -- is buildNeedReceivedInCategorySql().
        --
        -- Plus every need the business was ever matched to outside its primary category -- a
        -- related service, an additional subcategory, a need posted on its whole section -- pushed
        -- or not, and the needs of every primary category it has since left.
        -- need_business_exposures is the permanent record of both: the category half counts only
        -- the current primary, from the moment it became primary. The match rows themselves are
        -- removed when a business drops a service and once a need closes, so counting off them
        -- would rewrite history. Delivery rows stay in as well: a dispatch whose match write
        -- failed still pushed the need.
        --
        -- A need the owner posted themselves is never received by their own business, whichever
        -- way it would otherwise count: the same self-deal rule matching, the feed and
        -- createOffer apply. It guards the delivery rows too, which predate that rule in dispatch.
        (SELECT COUNT(*)
           FROM needs n
          WHERE n."userId" <> p."ownerUserId"
            AND (
                 EXISTS (
                  SELECT 1 FROM need_business_exposures e
                   WHERE e."needId" = n.id AND e."businessId" = p.id
                )
             OR EXISTS (
                  SELECT 1 FROM need_notification_deliveries d
                   WHERE d."needId" = n.id AND d."businessId" = p.id
                )
             OR ${buildNeedReceivedInCategorySql(PAGE_BUSINESS)}
            ))                                                        AS "needsReceived",

        (SELECT COUNT(*)
           FROM need_views nv
          WHERE nv."businessId" = p.id)                               AS "needsOpened",

        (SELECT COUNT(*)
           FROM offers o
          WHERE o."businessId" = p.id)                                AS "offersSubmitted",

        (SELECT COUNT(DISTINCT m."chatId")
           FROM messages m
           JOIN chats ch ON ch.id = m."chatId"
          WHERE ch."businessId" = p.id
            AND m."senderId" = p."ownerUserId")                       AS "contactsInitiated",

        (SELECT COUNT(*)
           FROM bookings bk
          WHERE bk."businessId" = p.id)                               AS "bookings",

        (SELECT COUNT(*)
           FROM reels r
          WHERE r."businessId" = p.id
            AND r.status = 'ACTIVE')                                  AS "reels",

        sub.status                                                    AS "billingStatus",

        -- Mirrors BillingService.isInGracePeriod(): only PAST_DUE has a grace
        -- window, and it still counts as PAID until it closes.
        COALESCE(
          sub.status = 'PAST_DUE'
          AND sub."currentPeriodEndAt"
                + make_interval(days => ${BILLING_GRACE_PERIOD_DAYS}::int) >= NOW(),
          FALSE
        )                                                             AS "isInGracePeriod"

      FROM page p
      -- One LATERAL instead of a correlated subquery per column: status and
      -- currentPeriodEndAt have to come from the same (latest) subscription row.
      LEFT JOIN LATERAL (
        SELECT bs.status, bs."currentPeriodEndAt"
          FROM billing_subscriptions bs
         WHERE bs."businessId" = p.id
         ORDER BY bs."createdAt" DESC
         LIMIT 1
      ) sub ON TRUE
      ORDER BY p."createdAt" DESC, p.id DESC
    `;

    const hasNextPage = rows.length > limit;
    const items = hasNextPage ? rows.slice(0, limit) : rows;

    let nextCursor: string | null = null;
    if (hasNextPage && items.length > 0) {
      const lastItem = items[items.length - 1];
      nextCursor = encodeAdminCursor({
        createdAt: lastItem.createdAt.toISOString(),
        id: lastItem.id,
      });
    }

    const mapped: AdminBusinessActivityItemDto[] = items.map((row) => ({
      id: row.id,
      name: row.name,
      city: row.city,
      category: { id: row.categoryId, title: row.categoryTitle },
      lastActiveAt: row.lastActiveAt ? row.lastActiveAt.toISOString() : null,
      profileCompletion: Number(row.profileCompletion),
      needsReceived: Number(row.needsReceived),
      needsOpened: Number(row.needsOpened),
      offersSubmitted: Number(row.offersSubmitted),
      contactsInitiated: Number(row.contactsInitiated),
      bookings: Number(row.bookings),
      reels: Number(row.reels),
      subscription: {
        billing: row.billingStatus,
        launchProgram: row.launchProgramStatus,
        isInGracePeriod: row.isInGracePeriod,
      },
    }));

    return {
      items: mapped,
      meta: {
        nextCursor,
        hasNextPage,
      },
    };
  }

  async getNeeds(query: GetAdminNeedsQueryDto): Promise<AdminNeedsResponseDto> {
    const limit = query.limit ?? 20;

    // Build WHERE clause
    const where: Prisma.NeedWhereInput = {
      ...(query.unmatchedOnly && { noMatchReason: { not: null } }),
      ...(query.outcomeStatus &&
        (query.outcomeStatus === NeedOutcomeStatus.PENDING
          ? { feedback: null }
          : { feedback: { outcomeStatus: query.outcomeStatus } })),
      ...(query.categoryId && { categoryId: query.categoryId }),
      // A need has coordinates but no city of its own — the author's address supplies it,
      // the same value the admin list renders in its Location column.
      ...(query.city && { user: { address: { city: query.city } } }),
      ...((query.createdFrom || query.createdTo) && {
        createdAt: {
          ...(query.createdFrom && { gte: new Date(query.createdFrom) }),
          ...(query.createdTo && { lte: new Date(query.createdTo) }),
        },
      }),
    };

    // Decode cursor if provided
    let cursorCondition: Prisma.NeedWhereInput = {};
    if (query.cursor) {
      const decoded = decodeAdminCursor(query.cursor);
      cursorCondition = {
        OR: [
          {
            createdAt: {
              lt: new Date(decoded.createdAt),
            },
          },
          {
            createdAt: new Date(decoded.createdAt),
            id: {
              lt: decoded.id,
            },
          },
        ],
      };
    }

    // Fetch items (limit + 1 to check hasNextPage)
    const needs = await this.prisma.need.findMany({
      where: {
        AND: [where, cursorCondition],
      },
      take: limit + 1,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: ADMIN_NEED_LIST_SELECT,
    });

    const hasNextPage = needs.length > limit;
    const items = hasNextPage ? needs.slice(0, limit) : needs;

    // Encode next cursor
    let nextCursor: string | null = null;
    if (hasNextPage && items.length > 0) {
      const lastItem = items[items.length - 1];
      nextCursor = encodeAdminCursor({
        createdAt: lastItem.createdAt.toISOString(),
        id: lastItem.id,
      });
    }

    return {
      items: items.map((need) => this.mapNeedListItem(need)),
      meta: {
        nextCursor,
        hasNextPage,
      },
    };
  }

  /**
   * Full card for a single need.
   *
   * Separate from the list on purpose: the alert mail links straight here by id, and by the time
   * an admin opens it the need may sit far beyond the first page of the cursor-paginated list.
   */
  async getNeed(needId: string): Promise<AdminNeedDetailDto> {
    const need = await this.prisma.need.findUnique({
      where: { id: needId },
      select: {
        ...ADMIN_NEED_LIST_SELECT,
        updatedAt: true,
        _count: { select: { offers: true } },
      },
    });

    if (!need) {
      throw new NotFoundException('Need not found');
    }

    return {
      ...this.mapNeedListItem(need),
      updatedAt: need.updatedAt.toISOString(),
      offersCount: need._count.offers,
      notificationStats: await this.getNeedNotificationStats(needId, need.matchedBusinessCount),
    };
  }

  /**
   * Per-recipient delivery log for one need: who the push was aimed at, how far it got and, when
   * it failed, why.
   *
   * Failed rows come first: the whole point of the screen is "which business did not get it".
   * `status` is a Postgres enum, so ordering it `desc` puts `FAILED` (declared last) on top and
   * walks the rest of the ladder down from `OPENED`; a page boundary therefore never hides a
   * failure behind a delivered row.
   *
   * `businessId` closes the ordering. Business names are not unique, and a cursor can only resume
   * from a position it can compare in full — without the tie-breaker a boundary landing between
   * two same-named businesses would drop or repeat one of them.
   */
  async getNeedNotifications(
    needId: string,
    query: GetAdminNeedNotificationsQueryDto,
  ): Promise<AdminNeedNotificationsResponseDto> {
    const limit = query.limit ?? ADMIN_NEED_NOTIFICATIONS_DEFAULT_LIMIT;

    // 404 on every page, not just the first: the log of a deleted need is not an empty log.
    const need = await this.prisma.need.findUnique({
      where: { id: needId },
      select: { id: true },
    });

    if (!need) {
      throw new NotFoundException('Need not found');
    }

    let cursorCondition: Prisma.NeedNotificationDeliveryWhereInput = {};
    if (query.cursor) {
      const decoded = decodeNeedNotificationCursor(query.cursor);
      cursorCondition = {
        OR: [
          // Past the cursor's rung of the ladder entirely.
          { status: { in: statusesBelow(decoded.status) } },
          // Same rung, further down the alphabet.
          { status: decoded.status, business: { name: { gt: decoded.businessName } } },
          // Same rung, same name — split by id.
          {
            status: decoded.status,
            business: { name: decoded.businessName },
            businessId: { gt: decoded.businessId },
          },
        ],
      };
    }

    const deliveries = await this.prisma.needNotificationDelivery.findMany({
      where: { AND: [{ needId }, cursorCondition] },
      take: limit + 1,
      orderBy: [{ status: 'desc' }, { business: { name: 'asc' } }, { businessId: 'asc' }],
      select: {
        businessId: true,
        status: true,
        failureReason: true,
        failureDetail: true,
        attemptedAt: true,
        sentAt: true,
        deliveredAt: true,
        openedAt: true,
        business: { select: { name: true } },
      },
    });

    const hasNextPage = deliveries.length > limit;
    const items = hasNextPage ? deliveries.slice(0, limit) : deliveries;

    let nextCursor: string | null = null;
    if (hasNextPage && items.length > 0) {
      const lastItem = items[items.length - 1];
      nextCursor = encodeNeedNotificationCursor({
        status: lastItem.status,
        businessName: lastItem.business.name,
        businessId: lastItem.businessId,
      });
    }

    return {
      items: items.map((delivery) => ({
        businessId: delivery.businessId,
        businessName: delivery.business.name,
        status: delivery.status,
        failureReason: delivery.failureReason,
        failureDetail: delivery.failureDetail,
        attemptedAt: delivery.attemptedAt.toISOString(),
        sentAt: delivery.sentAt?.toISOString() ?? null,
        deliveredAt: delivery.deliveredAt?.toISOString() ?? null,
        openedAt: delivery.openedAt?.toISOString() ?? null,
      })),
      meta: {
        nextCursor,
        hasNextPage,
      },
    };
  }

  /**
   * Rolls the delivery rows of one need up into a funnel.
   *
   * The ladder only moves forward, so each counter includes the rows that went past it — a row in
   * `OPENED` was also sent and (unless it was tapped from the lock screen) delivered.
   *
   * With no rows at all the need either predates delivery tracking or never went through matching:
   * `matchedBusinessCount` still answers "how many businesses were on the list", so it fills
   * `attempted`, and `tracked: false` tells the panel the rest of the funnel is unknown rather
   * than zero.
   */
  private async getNeedNotificationStats(
    needId: string,
    matchedBusinessCount: number | null,
  ): Promise<AdminNeedNotificationStatsDto> {
    const grouped = await this.prisma.needNotificationDelivery.groupBy({
      by: ['status'],
      where: { needId },
      _count: { _all: true },
    });

    const countOf = (status: NeedNotificationStatus): number =>
      grouped.find((row) => row.status === status)?._count._all ?? 0;

    const total = grouped.reduce((sum, row) => sum + row._count._all, 0);
    const opened = countOf(NeedNotificationStatus.OPENED);
    const delivered = countOf(NeedNotificationStatus.DELIVERED) + opened;
    const sent = countOf(NeedNotificationStatus.SENT) + delivered;

    return {
      attempted: total > 0 ? total : (matchedBusinessCount ?? 0),
      sent,
      delivered,
      opened,
      failed: countOf(NeedNotificationStatus.FAILED),
      tracked: total > 0,
    };
  }

  private mapNeedListItem(
    need: Prisma.NeedGetPayload<{ select: typeof ADMIN_NEED_LIST_SELECT }>,
  ): AdminNeedListItemDto {
    const outcomeStatus = need.feedback ? need.feedback.outcomeStatus : NeedOutcomeStatus.PENDING;
    return {
      id: need.id,
      description: need.description,
      status: need.status,
      createdAt: need.createdAt.toISOString(),
      price: need.price,
      urgency: need.urgency,
      lat: need.lat,
      lng: need.lng,
      expiresAt: need.expiresAt.toISOString(),
      matchedBusinessCount: need.matchedBusinessCount,
      noMatchReason: need.noMatchReason,
      matchRadiusKm: need.matchRadiusKm,
      matchedAt: need.matchedAt?.toISOString() ?? null,
      outcomeStatus,
      feedback: need.feedback
        ? {
            id: need.feedback.id,
            wasContacted: need.feedback.wasContacted,
            hiredBusiness: need.feedback.hiredBusiness,
            hiredBusinessId: need.feedback.hiredBusinessId,
            hiredBusinessName: need.feedback.hiredBusinessRel?.name ?? null,
            stillNeedHelp: need.feedback.stillNeedHelp,
            comments: need.feedback.comments,
            outcomeStatus: need.feedback.outcomeStatus,
            createdAt: need.feedback.createdAt.toISOString(),
          }
        : null,
      category: need.category,
      user: need.user,
    };
  }

  async getBusiness(businessId: string): Promise<AdminBusinessDetailDto> {
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      include: {
        logo: {
          select: {
            id: true,
            url: true,
            type: true,
          },
        },
        owner: {
          select: {
            id: true,
            email: true,
            username: true,
            phone: true,
          },
        },
        category: {
          select: {
            id: true,
            title: true,
            slug: true,
            description: true,
            requiresVerification: true,
            gracePeriodHours: true,
          },
        },
        businessCategories: {
          select: { category: { select: { id: true, title: true, slug: true } } },
        },
        address: {
          select: {
            id: true,
            countryCode: true,
            city: true,
            state: true,
            addressLine1: true,
            addressLine2: true,
            zip: true,
          },
        },
        files: {
          select: {
            id: true,
            url: true,
            type: true,
            mimeType: true,
            sizeBytes: true,
            originalName: true,
            createdAt: true,
          },
          orderBy: {
            createdAt: 'desc',
          },
        },
        verifications: {
          orderBy: {
            createdAt: 'desc',
          },
          include: {
            verificationFile: {
              select: {
                id: true,
                url: true,
                mimeType: true,
                originalName: true,
              },
            },
            requestedCategory: { select: { id: true, title: true, slug: true } },
          },
        },
        businessVideo: {
          select: {
            id: true,
            processingStatus: true,
            processedUrl: true,
            thumbnailUrl: true,
            durationSeconds: true,
            width: true,
            height: true,
            status: true,
          },
        },
      },
    });

    if (!business) {
      throw new NotFoundException('Business not found');
    }

    return {
      id: business.id,
      name: business.name,
      phone: business.phone,
      preferredContactMethod: business.preferredContactMethod ?? 'CALL',
      status: business.status,
      verificationWaivedAt: business.verificationWaivedAt?.toISOString() ?? null,
      createdAt: business.createdAt.toISOString(),
      updatedAt: business.updatedAt.toISOString(),
      logo: business.logo
        ? {
            id: business.logo.id,
            url: business.logo.url,
            type: business.logo.type,
          }
        : null,
      owner: {
        id: business.owner.id,
        email: business.owner.email,
        username: business.owner.username,
        phone: business.owner.phone,
      },
      category: {
        id: business.category.id,
        title: business.category.title,
        slug: business.category.slug,
        description: business.category.description,
        requiresVerification: business.category.requiresVerification,
        gracePeriodHours: business.category.gracePeriodHours,
      },
      // Same shape as on the public profile: the main category is not repeated, the rest go by title.
      additionalCategories: business.businessCategories
        .map((link) => link.category)
        .filter((category) => category.id !== business.category.id)
        .sort((a, b) => a.title.localeCompare(b.title)),
      address: business.address
        ? {
            id: business.address.id,
            countryCode: business.address.countryCode,
            city: business.address.city,
            state: business.address.state,
            addressLine1: business.address.addressLine1,
            addressLine2: business.address.addressLine2,
            zip: business.address.zip,
          }
        : null,
      files: business.files.map((file) => ({
        id: file.id,
        url: file.url,
        type: file.type,
        mimeType: file.mimeType,
        sizeBytes: file.sizeBytes,
        originalName: file.originalName,
        createdAt: file.createdAt.toISOString(),
      })),
      verifications: business.verifications.map((v) => ({
        id: v.id,
        status: v.status,
        submittedAt: v.submittedAt?.toISOString() ?? null,
        reviewedAt: v.reviewedAt?.toISOString() ?? null,
        rejectionReason: v.rejectionReason,
        resubmissionReason: v.resubmissionReason,
        createdAt: v.createdAt.toISOString(),
        reviewedByAdminId: v.reviewedByAdminId,
        verificationFile: v.verificationFile
          ? {
              id: v.verificationFile.id,
              url: v.verificationFile.url,
              mimeType: v.verificationFile.mimeType,
              originalName: v.verificationFile.originalName,
            }
          : null,
        requestedCategory: v.requestedCategory,
      })),
      video: business.businessVideo ?? null,
    };
  }

  async updateBusinessContactDetails(
    businessId: string,
    dto: UpdateBusinessContactDetailsDto,
  ): Promise<AdminBusinessDetailDto> {
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      include: { owner: true },
    });

    if (!business) {
      throw new NotFoundException('Business not found');
    }

    if (dto.ownerPhone !== undefined && dto.ownerPhone !== business.owner.phone) {
      if (dto.ownerPhone) {
        const existingUser = await this.prisma.user.findFirst({
          where: {
            phone: dto.ownerPhone,
            id: { not: business.ownerUserId },
          },
        });
        if (existingUser) {
          throw new BadRequestException('This registered phone number is already in use by another account');
        }
      }
    }

    await this.prisma.$transaction(async (tx) => {
      const businessData: Prisma.BusinessUpdateInput = {};
      if (dto.phone !== undefined) businessData.phone = dto.phone;
      if (dto.email !== undefined) businessData.email = dto.email;
      if (dto.preferredContactMethod !== undefined) {
        businessData.preferredContactMethod = dto.preferredContactMethod;
      }

      if (Object.keys(businessData).length > 0) {
        await tx.business.update({
          where: { id: businessId },
          data: businessData,
        });
      }

      const ownerData: Prisma.UserUpdateInput = {};
      if (dto.ownerPhone !== undefined) ownerData.phone = dto.ownerPhone || null;
      if (dto.ownerName !== undefined) ownerData.username = dto.ownerName || null;

      if (Object.keys(ownerData).length > 0) {
        await tx.user.update({
          where: { id: business.ownerUserId },
          data: ownerData,
        });
      }
    });

    return this.getBusiness(businessId);
  }

  /**
   * Moves a business to other categories from the admin panel. The same move as the owner's
   * profile edit and an approved verification request (`changeBusinessCategories`), except that
   * the admin may place a business into a category that requires verification without an
   * approved one: the move then counts in place of that verification. The business gets no
   * grace deadline and is activated the way an approval activates it, so the owner has nothing
   * left to do.
   */
  async changeBusinessCategories(
    businessId: string,
    dto: ChangeBusinessCategoriesDto,
    adminUserId: string,
  ): Promise<AdminBusinessDetailDto> {
    const change = await this.prisma.$transaction(async (tx) => {
      const business = await tx.business.findUnique({
        where: { id: businessId },
        select: {
          id: true,
          categoryId: true,
          price: true,
          status: true,
          owner: { select: { id: true, onboardingStep: true } },
        },
      });

      if (!business) {
        throw new NotFoundException('Business not found');
      }

      const change = await changeBusinessCategories(
        tx,
        business,
        dto.categoryId,
        dto.additionalCategoryIds,
        { adminUserId },
      );

      // The admin cannot set a price, so a priceless business (a realtor) stays where it is
      // until its owner sets one. Throwing rolls the move back.
      if (
        change.changed &&
        business.price === null &&
        change.primary.slug !== REALTORS_CATEGORY_SLUG
      ) {
        throw new BadRequestException(
          'The business has no price. The owner has to set one before it can move to this category',
        );
      }

      if (change.verificationWaived) {
        await this.activateAfterVerificationWaiver(tx, business);
      }

      return change;
    });

    // After the commit, like every dispatch. A move brings in the needs of the new categories,
    // as the owner's own change does.
    if (change.changed) {
      await this.notificationsService.queueBusinessRematch(businessId, {
        notifyNewMatches: true,
        notifyCategoryMatches: true,
      });
    }

    return this.getBusiness(businessId);
  }

  /**
   * What `approveVerification` does to the business, for a waiver: a business held back by the
   * missing verification becomes ACTIVE, and an owner stopped on the verification step of
   * onboarding finishes it. A business still on an earlier step is left alone -- its onboarding
   * lets it through the verification step once it gets there. A SUSPENDED one stays suspended.
   */
  private async activateAfterVerificationWaiver(
    tx: Prisma.TransactionClient,
    business: {
      id: string;
      status: BusinessStatus;
      owner: { id: string; onboardingStep: number | null };
    },
  ): Promise<void> {
    const { onboardingStep } = business.owner;
    if (onboardingStep !== null && onboardingStep !== 4) return;

    if (business.status === BusinessStatus.PENDING || business.status === BusinessStatus.REJECTED) {
      await tx.business.update({
        where: { id: business.id },
        data: { status: BusinessStatus.ACTIVE },
      });
    }

    if (onboardingStep === 4) {
      await this.launchProgramService.activateBusinessIfNeeded(tx, business.id);
      await tx.user.update({ where: { id: business.owner.id }, data: { onboardingStep: null } });
    }
  }

  async getStatisticsSummary(
    query: GetAdminStatisticsQueryDto = {},
  ): Promise<AdminStatisticsSummaryDto> {
    const now = new Date();
    let startDate: Date;
    let endDate: Date;
    let preset = query.datePreset ?? AdminStatisticsDatePreset.LAST_7_DAYS;

    if (query.startDate || query.endDate) {
      preset = AdminStatisticsDatePreset.CUSTOM;
    }

    switch (preset) {
      case AdminStatisticsDatePreset.TODAY: {
        startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
        endDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
        break;
      }
      case AdminStatisticsDatePreset.THIS_MONTH: {
        startDate = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
        endDate = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
        break;
      }
      case AdminStatisticsDatePreset.CUSTOM: {
        if (query.startDate) {
          const parsed = new Date(query.startDate);
          startDate = isNaN(parsed.getTime())
            ? new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)
            : new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate(), 0, 0, 0, 0);
        } else {
          startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        }

        if (query.endDate) {
          const parsed = new Date(query.endDate);
          endDate = isNaN(parsed.getTime())
            ? new Date()
            : new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate(), 23, 59, 59, 999);
        } else {
          endDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
        }
        break;
      }
      case AdminStatisticsDatePreset.ALL: {
        startDate = new Date('2020-01-01T00:00:00.000Z');
        endDate = new Date(now.getFullYear() + 1, 11, 31, 23, 59, 59, 999);
        break;
      }
      case AdminStatisticsDatePreset.LAST_7_DAYS:
      default: {
        preset = AdminStatisticsDatePreset.LAST_7_DAYS;
        const d = new Date(now);
        d.setDate(d.getDate() - 6);
        d.setHours(0, 0, 0, 0);
        startDate = d;
        endDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
        break;
      }
    }

    const city = query.city?.trim() || null;
    const categoryId = query.categoryId?.trim() || null;
    const supportedCities = SUPPORTED_CITIES;

    let categoryTitle: string | null = null;
    if (categoryId) {
      const cat = await this.prisma.category.findUnique({
        where: { id: categoryId },
        select: { title: true },
      });
      categoryTitle = cat?.title ?? null;
    }

    // 1. Core Metrics Aggregation
    const metricsRows = await this.prisma.$queryRaw<
      Array<{
        total_users: bigint;
        new_users: bigint;
        total_businesses: bigint;
        new_businesses: bigint;
        needs_posted: bigint;
        matched_needs: bigint;
        zero_match_needs: bigint;
        completed_needs: bigint;
        cancelled_needs: bigint;
        total_reels: bigint;
      }>
    >`
      WITH
        users_base AS (
          SELECT 
            u.id, 
            u."createdAt", 
            COALESCE(
              ua.city, 
              (SELECT ba.city FROM businesses b JOIN addresses ba ON ba."businessId" = b.id WHERE b."ownerUserId" = u.id LIMIT 1)
            ) AS city
          FROM users u
          LEFT JOIN addresses ua ON ua."userId" = u.id
          WHERE u.status != 'DELETED'
        ),
        businesses_base AS (
          SELECT b.id, b."createdAt", b."categoryId", a.city
          FROM businesses b
          LEFT JOIN addresses a ON a."businessId" = b.id
          WHERE b.status IN ('ACTIVE', 'PENDING')
        ),
        needs_base AS (
          SELECT 
            n.id,
            n.status,
            n."categoryId",
            n."createdAt",
            n."matchedBusinessCount",
            n."noMatchReason",
            a.city,
            CASE 
              WHEN n."matchedBusinessCount" > 0 
                OR n.status IN ('MATCHED', 'BUSINESS_RESPONDED', 'IN_PROGRESS', 'COMPLETED')
                OR EXISTS (SELECT 1 FROM offers o WHERE o."needId" = n.id)
              THEN true 
              ELSE false 
            END AS is_matched,
            CASE 
              WHEN n."noMatchReason" IS NOT NULL 
                OR n."matchedBusinessCount" = 0 
                OR (n."matchedBusinessCount" IS NULL 
                    AND NOT EXISTS (SELECT 1 FROM offers o WHERE o."needId" = n.id) 
                    AND n.status NOT IN ('MATCHED', 'BUSINESS_RESPONDED', 'IN_PROGRESS', 'COMPLETED'))
              THEN true 
              ELSE false 
            END AS is_zero_match
          FROM needs n
          JOIN users u ON n."userId" = u.id
          LEFT JOIN addresses a ON a."userId" = u.id
        )
      SELECT 
        (SELECT COUNT(*) FROM users_base WHERE (${city}::text IS NOT NULL AND city = ${city}::text) OR (${city}::text IS NULL AND city = ANY(${supportedCities}::text[]))) AS total_users,
        (SELECT COUNT(*) FROM users_base WHERE ((${city}::text IS NOT NULL AND city = ${city}::text) OR (${city}::text IS NULL AND city = ANY(${supportedCities}::text[]))) AND "createdAt" >= ${startDate} AND "createdAt" <= ${endDate}) AS new_users,
        (SELECT COUNT(*) FROM businesses_base WHERE ((${city}::text IS NOT NULL AND city = ${city}::text) OR (${city}::text IS NULL AND city = ANY(${supportedCities}::text[]))) AND (${categoryId}::text IS NULL OR "categoryId" = ${categoryId}::text)) AS total_businesses,
        (SELECT COUNT(*) FROM businesses_base WHERE ((${city}::text IS NOT NULL AND city = ${city}::text) OR (${city}::text IS NULL AND city = ANY(${supportedCities}::text[]))) AND (${categoryId}::text IS NULL OR "categoryId" = ${categoryId}::text) AND "createdAt" >= ${startDate} AND "createdAt" <= ${endDate}) AS new_businesses,
        (SELECT COUNT(*) FROM needs_base WHERE ((${city}::text IS NOT NULL AND city = ${city}::text) OR (${city}::text IS NULL AND city = ANY(${supportedCities}::text[]))) AND (${categoryId}::text IS NULL OR "categoryId" = ${categoryId}::text) AND "createdAt" >= ${startDate} AND "createdAt" <= ${endDate}) AS needs_posted,
        (SELECT COUNT(*) FROM needs_base WHERE ((${city}::text IS NOT NULL AND city = ${city}::text) OR (${city}::text IS NULL AND city = ANY(${supportedCities}::text[]))) AND (${categoryId}::text IS NULL OR "categoryId" = ${categoryId}::text) AND "createdAt" >= ${startDate} AND "createdAt" <= ${endDate} AND is_matched) AS matched_needs,
        (SELECT COUNT(*) FROM needs_base WHERE ((${city}::text IS NOT NULL AND city = ${city}::text) OR (${city}::text IS NULL AND city = ANY(${supportedCities}::text[]))) AND (${categoryId}::text IS NULL OR "categoryId" = ${categoryId}::text) AND "createdAt" >= ${startDate} AND "createdAt" <= ${endDate} AND is_zero_match) AS zero_match_needs,
        (SELECT COUNT(*) FROM needs_base WHERE ((${city}::text IS NOT NULL AND city = ${city}::text) OR (${city}::text IS NULL AND city = ANY(${supportedCities}::text[]))) AND (${categoryId}::text IS NULL OR "categoryId" = ${categoryId}::text) AND "createdAt" >= ${startDate} AND "createdAt" <= ${endDate} AND status = 'COMPLETED') AS completed_needs,
        (SELECT COUNT(*) FROM needs_base WHERE ((${city}::text IS NOT NULL AND city = ${city}::text) OR (${city}::text IS NULL AND city = ANY(${supportedCities}::text[]))) AND (${categoryId}::text IS NULL OR "categoryId" = ${categoryId}::text) AND "createdAt" >= ${startDate} AND "createdAt" <= ${endDate} AND status = 'CANCELLED') AS cancelled_needs,
        (SELECT COUNT(*) FROM reels WHERE status = 'ACTIVE') AS total_reels;
    `;

    const metrics = metricsRows[0] || {
      total_users: BigInt(0),
      new_users: BigInt(0),
      total_businesses: BigInt(0),
      new_businesses: BigInt(0),
      needs_posted: BigInt(0),
      matched_needs: BigInt(0),
      zero_match_needs: BigInt(0),
      completed_needs: BigInt(0),
      cancelled_needs: BigInt(0),
      total_reels: BigInt(0),
    };

    const totalUsers = Number(metrics.total_users);
    const newUsers = Number(metrics.new_users);
    const totalBusinesses = Number(metrics.total_businesses);
    const newBusinesses = Number(metrics.new_businesses);
    const needsPosted = Number(metrics.needs_posted);
    const matchedNeeds = Number(metrics.matched_needs);
    const zeroMatchNeeds = Number(metrics.zero_match_needs);
    const completedNeeds = Number(metrics.completed_needs);
    const cancelledNeeds = Number(metrics.cancelled_needs);
    const totalReels = Number(metrics.total_reels);

    const conversionRate =
      needsPosted > 0 ? Number(((completedNeeds / needsPosted) * 100).toFixed(1)) : 0;

    const matchRate = needsPosted > 0 ? Number(((matchedNeeds / needsPosted) * 100).toFixed(1)) : 0;

    // 2. Timeline Aggregation (bounded for continuous graphing)
    const daySpan = Math.ceil((endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24));
    let timeline: TimelinePointDto[] = [];

    if (daySpan <= 90) {
      const timelineRows = await this.prisma.$queryRaw<
        Array<{
          day: string;
          needs_posted: bigint;
          matched_needs: bigint;
          completed_needs: bigint;
          cancelled_needs: bigint;
          new_users: bigint;
          new_businesses: bigint;
        }>
      >`
        WITH date_series AS (
          SELECT generate_series(
            date_trunc('day', ${startDate}::timestamp),
            date_trunc('day', ${endDate}::timestamp),
            interval '1 day'
          )::date AS day
        ),
        needs_daily AS (
          SELECT
            date_trunc('day', n."createdAt")::date AS day,
            COUNT(n.id) AS needs_posted,
            COUNT(CASE WHEN n."matchedBusinessCount" > 0 OR n.status IN ('MATCHED', 'BUSINESS_RESPONDED', 'IN_PROGRESS', 'COMPLETED') OR EXISTS (SELECT 1 FROM offers o WHERE o."needId" = n.id) THEN 1 END) AS matched_needs,
            COUNT(CASE WHEN n.status = 'COMPLETED' THEN 1 END) AS completed_needs,
            COUNT(CASE WHEN n.status = 'CANCELLED' THEN 1 END) AS cancelled_needs
          FROM needs n
          JOIN users u ON n."userId" = u.id
          LEFT JOIN addresses a ON a."userId" = u.id
          WHERE (
            (${city}::text IS NOT NULL AND a.city = ${city}::text)
            OR (${city}::text IS NULL AND a.city = ANY(${supportedCities}::text[]))
          )
            AND (${categoryId}::text IS NULL OR n."categoryId" = ${categoryId}::text)
            AND n."createdAt" >= ${startDate} AND n."createdAt" <= ${endDate}
          GROUP BY 1
        ),
        users_daily AS (
          SELECT
            date_trunc('day', u."createdAt")::date AS day,
            COUNT(DISTINCT u.id) AS new_users
          FROM users u
          LEFT JOIN addresses ua ON ua."userId" = u.id
          LEFT JOIN businesses b ON b."ownerUserId" = u.id
          LEFT JOIN addresses ba ON ba."businessId" = b.id
          WHERE u.status != 'DELETED'
            AND (
              (${city}::text IS NOT NULL AND COALESCE(ua.city, ba.city) = ${city}::text)
              OR (${city}::text IS NULL AND COALESCE(ua.city, ba.city) = ANY(${supportedCities}::text[]))
            )
            AND u."createdAt" >= ${startDate} AND u."createdAt" <= ${endDate}
          GROUP BY 1
        ),
        biz_daily AS (
          SELECT
            date_trunc('day', b."createdAt")::date AS day,
            COUNT(b.id) AS new_businesses
          FROM businesses b
          LEFT JOIN addresses a ON a."businessId" = b.id
          WHERE b.status IN ('ACTIVE', 'PENDING')
            AND (
              (${city}::text IS NOT NULL AND a.city = ${city}::text)
              OR (${city}::text IS NULL AND a.city = ANY(${supportedCities}::text[]))
            )
            AND (${categoryId}::text IS NULL OR b."categoryId" = ${categoryId}::text)
            AND b."createdAt" >= ${startDate} AND b."createdAt" <= ${endDate}
          GROUP BY 1
        )
        SELECT
          to_char(ds.day, 'YYYY-MM-DD') AS day,
          COALESCE(nd.needs_posted, 0) AS needs_posted,
          COALESCE(nd.matched_needs, 0) AS matched_needs,
          COALESCE(nd.completed_needs, 0) AS completed_needs,
          COALESCE(nd.cancelled_needs, 0) AS cancelled_needs,
          COALESCE(ud.new_users, 0) AS new_users,
          COALESCE(bd.new_businesses, 0) AS new_businesses
        FROM date_series ds
        LEFT JOIN needs_daily nd ON nd.day = ds.day
        LEFT JOIN users_daily ud ON ud.day = ds.day
        LEFT JOIN biz_daily bd ON bd.day = ds.day
        ORDER BY ds.day ASC;
      `;

      timeline = timelineRows.map((r) => {
        const d = new Date(r.day + 'T00:00:00');
        const formattedDate = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
        return {
          date: r.day,
          formattedDate,
          needsPosted: Number(r.needs_posted),
          matchedNeeds: Number(r.matched_needs),
          completedNeeds: Number(r.completed_needs),
          cancelledNeeds: Number(r.cancelled_needs),
          newUsers: Number(r.new_users),
          newBusinesses: Number(r.new_businesses),
        };
      });
    } else {
      // For spans > 90 days, group by active dates
      const timelineRows = await this.prisma.$queryRaw<
        Array<{
          day: string;
          needs_posted: bigint;
          matched_needs: bigint;
          completed_needs: bigint;
          cancelled_needs: bigint;
          new_users: bigint;
          new_businesses: bigint;
        }>
      >`
        WITH events AS (
          SELECT date_trunc('day', n."createdAt")::date AS day 
          FROM needs n
          JOIN users u ON n."userId" = u.id
          LEFT JOIN addresses a ON a."userId" = u.id
          WHERE (
            (${city}::text IS NOT NULL AND a.city = ${city}::text)
            OR (${city}::text IS NULL AND a.city = ANY(${supportedCities}::text[]))
          )
            AND (${categoryId}::text IS NULL OR n."categoryId" = ${categoryId}::text)
            AND n."createdAt" >= ${startDate} AND n."createdAt" <= ${endDate}
          UNION
          SELECT date_trunc('day', u."createdAt")::date AS day 
          FROM users u
          LEFT JOIN addresses ua ON ua."userId" = u.id
          LEFT JOIN businesses b ON b."ownerUserId" = u.id
          LEFT JOIN addresses ba ON ba."businessId" = b.id
          WHERE u.status != 'DELETED'
            AND (
              (${city}::text IS NOT NULL AND COALESCE(ua.city, ba.city) = ${city}::text)
              OR (${city}::text IS NULL AND COALESCE(ua.city, ba.city) = ANY(${supportedCities}::text[]))
            )
            AND u."createdAt" >= ${startDate} AND u."createdAt" <= ${endDate}
          UNION
          SELECT date_trunc('day', b."createdAt")::date AS day 
          FROM businesses b
          LEFT JOIN addresses a ON a."businessId" = b.id
          WHERE b.status IN ('ACTIVE', 'PENDING')
            AND (
              (${city}::text IS NOT NULL AND a.city = ${city}::text)
              OR (${city}::text IS NULL AND a.city = ANY(${supportedCities}::text[]))
            )
            AND (${categoryId}::text IS NULL OR b."categoryId" = ${categoryId}::text)
            AND b."createdAt" >= ${startDate} AND b."createdAt" <= ${endDate}
        ),
        needs_daily AS (
          SELECT
            date_trunc('day', n."createdAt")::date AS day,
            COUNT(n.id) AS needs_posted,
            COUNT(CASE WHEN n."matchedBusinessCount" > 0 OR n.status IN ('MATCHED', 'BUSINESS_RESPONDED', 'IN_PROGRESS', 'COMPLETED') OR EXISTS (SELECT 1 FROM offers o WHERE o."needId" = n.id) THEN 1 END) AS matched_needs,
            COUNT(CASE WHEN n.status = 'COMPLETED' THEN 1 END) AS completed_needs,
            COUNT(CASE WHEN n.status = 'CANCELLED' THEN 1 END) AS cancelled_needs
          FROM needs n
          JOIN users u ON n."userId" = u.id
          LEFT JOIN addresses a ON a."userId" = u.id
          WHERE (
            (${city}::text IS NOT NULL AND a.city = ${city}::text)
            OR (${city}::text IS NULL AND a.city = ANY(${supportedCities}::text[]))
          )
            AND (${categoryId}::text IS NULL OR n."categoryId" = ${categoryId}::text)
            AND n."createdAt" >= ${startDate} AND n."createdAt" <= ${endDate}
          GROUP BY 1
        ),
        users_daily AS (
          SELECT
            date_trunc('day', u."createdAt")::date AS day,
            COUNT(DISTINCT u.id) AS new_users
          FROM users u
          LEFT JOIN addresses ua ON ua."userId" = u.id
          LEFT JOIN businesses b ON b."ownerUserId" = u.id
          LEFT JOIN addresses ba ON ba."businessId" = b.id
          WHERE u.status != 'DELETED'
            AND (
              (${city}::text IS NOT NULL AND COALESCE(ua.city, ba.city) = ${city}::text)
              OR (${city}::text IS NULL AND COALESCE(ua.city, ba.city) = ANY(${supportedCities}::text[]))
            )
            AND u."createdAt" >= ${startDate} AND u."createdAt" <= ${endDate}
          GROUP BY 1
        ),
        biz_daily AS (
          SELECT
            date_trunc('day', b."createdAt")::date AS day,
            COUNT(b.id) AS new_businesses
          FROM businesses b
          LEFT JOIN addresses a ON a."businessId" = b.id
          WHERE b.status IN ('ACTIVE', 'PENDING')
            AND (
              (${city}::text IS NOT NULL AND a.city = ${city}::text)
              OR (${city}::text IS NULL AND a.city = ANY(${supportedCities}::text[]))
            )
            AND (${categoryId}::text IS NULL OR b."categoryId" = ${categoryId}::text)
            AND b."createdAt" >= ${startDate} AND b."createdAt" <= ${endDate}
          GROUP BY 1
        )
        SELECT
          to_char(e.day, 'YYYY-MM-DD') AS day,
          COALESCE(nd.needs_posted, 0) AS needs_posted,
          COALESCE(nd.matched_needs, 0) AS matched_needs,
          COALESCE(nd.completed_needs, 0) AS completed_needs,
          COALESCE(nd.cancelled_needs, 0) AS cancelled_needs,
          COALESCE(ud.new_users, 0) AS new_users,
          COALESCE(bd.new_businesses, 0) AS new_businesses
        FROM events e
        LEFT JOIN needs_daily nd ON nd.day = e.day
        LEFT JOIN users_daily ud ON ud.day = e.day
        LEFT JOIN biz_daily bd ON bd.day = e.day
        ORDER BY e.day ASC;
      `;

      timeline = timelineRows.map((r) => {
        const d = new Date(r.day + 'T00:00:00');
        const formattedDate = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
        return {
          date: r.day,
          formattedDate,
          needsPosted: Number(r.needs_posted),
          matchedNeeds: Number(r.matched_needs),
          completedNeeds: Number(r.completed_needs),
          cancelledNeeds: Number(r.cancelled_needs),
          newUsers: Number(r.new_users),
          newBusinesses: Number(r.new_businesses),
        };
      });
    }

    // 3. Category Breakdown
    // One row per top-level category: a subcategory counts toward its section, otherwise the
    // breakdown grows from 15 rows to ~60. Businesses count by their primary category only, so
    // the rows still sum up to the business total — additional categories are left out on purpose.
    const catRows = await this.prisma.$queryRaw<
      Array<{
        categoryId: string;
        title: string;
        needs_count: bigint;
        businesses_count: bigint;
        completed_count: bigint;
      }>
    >`
      SELECT
        c.id as "categoryId",
        c.title,
        COUNT(DISTINCT n.id) as needs_count,
        COUNT(DISTINCT b.id) as businesses_count,
        COUNT(DISTINCT CASE WHEN n.status = 'COMPLETED' THEN n.id END) as completed_count
      FROM categories c
      LEFT JOIN categories member
        ON COALESCE(member."parentId", member.id) = c.id
      LEFT JOIN needs n
        ON n."categoryId" = member.id
        AND (
          (${city}::text IS NOT NULL AND EXISTS (
            SELECT 1 FROM users nu
            LEFT JOIN addresses na ON na."userId" = nu.id
            WHERE nu.id = n."userId" AND na.city = ${city}::text
          ))
          OR (${city}::text IS NULL AND EXISTS (
            SELECT 1 FROM users nu
            LEFT JOIN addresses na ON na."userId" = nu.id
            WHERE nu.id = n."userId" AND na.city = ANY(${supportedCities}::text[])
          ))
        )
        AND n."createdAt" >= ${startDate} AND n."createdAt" <= ${endDate}
      LEFT JOIN businesses b
        ON b."categoryId" = member.id
        AND b.status IN ('ACTIVE', 'PENDING')
        AND (
          (${city}::text IS NOT NULL AND EXISTS (
            SELECT 1 FROM addresses ba WHERE ba."businessId" = b.id AND ba.city = ${city}::text
          ))
          OR (${city}::text IS NULL AND EXISTS (
            SELECT 1 FROM addresses ba WHERE ba."businessId" = b.id AND ba.city = ANY(${supportedCities}::text[])
          ))
        )
      WHERE c."parentId" IS NULL
      GROUP BY c.id, c.title
      ORDER BY needs_count DESC, businesses_count DESC, c.title ASC;
    `;

    const categoryBreakdown: CategoryBreakdownItemDto[] = catRows.map((r) => ({
      categoryId: r.categoryId,
      title: r.title,
      needsCount: Number(r.needs_count),
      businessesCount: Number(r.businesses_count),
      completedCount: Number(r.completed_count),
    }));

    // Backwards-compatible businessesByCategory
    const businessesByCategory: BusinessByCategoryDto[] = categoryBreakdown.map((c) => ({
      categoryId: c.categoryId,
      title: c.title,
      count: c.businessesCount,
    }));

    // 4. Status Breakdown
    const statusRows = await this.prisma.$queryRaw<
      Array<{
        status: string;
        count: bigint;
      }>
    >`
      SELECT
        n.status,
        COUNT(n.id) as count
      FROM needs n
      JOIN users u ON n."userId" = u.id
      LEFT JOIN addresses a ON a."userId" = u.id
      WHERE (
        (${city}::text IS NOT NULL AND a.city = ${city}::text)
        OR (${city}::text IS NULL AND a.city = ANY(${supportedCities}::text[]))
      )
        AND (${categoryId}::text IS NULL OR n."categoryId" = ${categoryId}::text)
        AND n."createdAt" >= ${startDate} AND n."createdAt" <= ${endDate}
      GROUP BY n.status
      ORDER BY count DESC;
    `;

    const ALL_STATUS_CONFIG: Array<{ status: NeedStatus; label: string; color: string }> = [
      { status: NeedStatus.OPEN, label: 'Open', color: '#06B6D4' },
      { status: NeedStatus.MATCHED, label: 'Matched', color: '#3B82F6' },
      { status: NeedStatus.BUSINESS_RESPONDED, label: 'Responded', color: '#8B5CF6' },
      { status: NeedStatus.IN_PROGRESS, label: 'In Progress', color: '#F59E0B' },
      { status: NeedStatus.COMPLETED, label: 'Completed', color: '#10B981' },
      { status: NeedStatus.CANCELLED, label: 'Cancelled', color: '#EF4444' },
      { status: NeedStatus.EXPIRED, label: 'Expired', color: '#64748B' },
      { status: NeedStatus.ARCHIVED, label: 'Archived', color: '#94A3B8' },
    ];

    const countsByStatus = new Map<string, number>();
    for (const r of statusRows) {
      countsByStatus.set(r.status, Number(r.count));
    }

    const statusBreakdown: StatusBreakdownItemDto[] = ALL_STATUS_CONFIG.map((item) => ({
      status: item.status,
      label: item.label,
      count: countsByStatus.get(item.status) || 0,
      color: item.color,
    }));

    const definitions = {
      totalUsers:
        'Total registered platform users with active accounts (excluding deleted accounts), scoped to existing supported cities.',
      newUsers:
        'Number of new users who registered on the platform within the selected date range, scoped to existing supported cities.',
      totalBusinesses:
        'Total registered businesses currently in ACTIVE or PENDING status, scoped to the selected city and category filters.',
      newBusinesses:
        'Number of businesses onboarded within the selected date range, matching the city and category filters.',
      needsPosted:
        'Total number of needs submitted by community users within the selected date range, filtered by user city and need category.',
      matchedNeeds:
        'Needs created in the date range that successfully connected with ≥1 business (matchedBusinessCount > 0, received offers, or progressed to MATCHED, BUSINESS_RESPONDED, IN_PROGRESS, or COMPLETED status).',
      zeroMatchNeeds:
        'Needs created in the date range that did not connect with any business (noMatchReason recorded, matchedBusinessCount = 0, or expired/open with 0 offers).',
      completedNeeds:
        'Needs created in the date range that reached COMPLETED status, representing verified successful marketplace fulfillment.',
      cancelledNeeds:
        'Needs created in the date range that were marked CANCELLED by the user or admin.',
      conversionRate:
        'Marketplace fulfillment rate: percentage of posted needs that reached completion ((Completed Needs / Needs Posted) × 100). Returns 0.0% when 0 needs were posted.',
      matchRate:
        'Discovery match rate: percentage of posted needs that matched at least one business ((Matched Needs / Needs Posted) × 100). Returns 0.0% when 0 needs were posted.',
    };

    return {
      totalUsers,
      newUsers,
      totalBusinesses,
      newBusinesses,
      needsPosted,
      matchedNeeds,
      zeroMatchNeeds,
      completedNeeds,
      cancelledNeeds,
      conversionRate,
      matchRate,
      definitions,
      timeline,
      categoryBreakdown,
      statusBreakdown,
      filterSummary: {
        datePreset: preset,
        startDate: startDate.toISOString(),
        endDate: endDate.toISOString(),
        city,
        categoryId,
        categoryTitle,
      },
      businessesByCategory,
      totals: {
        users: totalUsers,
        businesses: totalBusinesses,
        newUsers,
        reels: totalReels,
      },
    };
  }

  async getVerifications(
    query: GetAdminVerificationsQueryDto,
  ): Promise<AdminVerificationsResponseDto> {
    const limit = query.limit ?? 20;

    // 1. where
    const where: Prisma.BusinessVerificationWhereInput = {
      ...(query.status && { status: query.status }),

      ...(query.search && {
        business: {
          name: {
            contains: query.search,
            mode: 'insensitive',
          },
        },
      }),

      ...(query.city && {
        business: {
          address: {
            city: query.city,
          },
        },
      }),

      ...(query.categoryId && {
        business: {
          categoryId: query.categoryId,
        },
      }),
    };

    // 2. cursor
    let cursorCondition: Prisma.BusinessVerificationWhereInput = {};
    if (query.cursor) {
      const decoded = decodeAdminCursor(query.cursor);

      cursorCondition = {
        OR: [
          { createdAt: { lt: new Date(decoded.createdAt) } },
          {
            createdAt: new Date(decoded.createdAt),
            id: { lt: decoded.id },
          },
        ],
      };
    }

    // 3. query
    const verifications = await this.prisma.businessVerification.findMany({
      where: {
        AND: [where, cursorCondition],
      },
      take: limit + 1,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: {
        verificationFile: {
          select: {
            id: true,
            url: true,
            mimeType: true,
            originalName: true,
          },
        },
        requestedCategory: { select: { id: true, title: true, slug: true } },
        business: {
          select: {
            id: true,
            name: true,
            phone: true,
            preferredContactMethod: true,
            logo: {
              select: {
                id: true,
                url: true,
                type: true,
              },
            },
            owner: {
              select: {
                email: true,
                username: true,
                phone: true,
              },
            },
          },
        },
      },
    });

    // 4. pagination
    const hasNextPage = verifications.length > limit;
    const items = hasNextPage ? verifications.slice(0, limit) : verifications;

    let nextCursor: string | null = null;
    if (hasNextPage && items.length > 0) {
      const last = items[items.length - 1];
      nextCursor = encodeAdminCursor({
        createdAt: last.createdAt.toISOString(),
        id: last.id,
      });
    }

    // 5. map to DTO
    const mapped = items.map((v) => this.mapVerificationToDto(v));

    return {
      items: mapped,
      meta: {
        hasNextPage,
        nextCursor,
      },
    };
  }

  async getVerification(id: string): Promise<AdminVerificationDetailDto> {
    const verification = await this.prisma.businessVerification.findUnique({
      where: { id },
      include: {
        verificationFile: {
          select: {
            id: true,
            url: true,
            mimeType: true,
            originalName: true,
          },
        },
        requestedCategory: { select: { id: true, title: true, slug: true } },
        business: {
          select: {
            id: true,
            name: true,
            logo: {
              select: {
                id: true,
                url: true,
                type: true,
              },
            },
            owner: {
              select: {
                email: true,
                username: true,
              },
            },
            category: {
              select: {
                id: true,
                title: true,
                slug: true,
                description: true,
                requiresVerification: true,
                gracePeriodHours: true,
              },
            },
            address: {
              select: {
                id: true,
                countryCode: true,
                city: true,
                state: true,
                addressLine1: true,
                addressLine2: true,
                zip: true,
              },
            },
            files: {
              select: {
                id: true,
                url: true,
                type: true,
                mimeType: true,
                sizeBytes: true,
                originalName: true,
                createdAt: true,
              },
              orderBy: {
                createdAt: 'desc',
              },
            },
          },
        },
      },
    });

    if (!verification) {
      throw new NotFoundException('Verification not found');
    }

    return this.mapVerificationToDto(verification, true);
  }

  private mapVerificationToDto(
    v: {
      id: string;
      status: BusinessVerificationStatus;
      submittedAt: Date | null;
      reviewedAt: Date | null;
      rejectionReason: string | null;
      createdAt: Date;
      verificationFile: {
        id: string;
        url: string;
        mimeType: string | null;
        originalName: string | null;
      } | null;
      requestedCategory: { id: string; title: string; slug: string } | null;
      business: {
        id: string;
        name: string;
        phone?: string | null;
        preferredContactMethod?: any;
        logo: {
          id: string;
          url: string;
          type: any;
        } | null;
        owner: {
          email: string | null;
          username: string | null;
          phone?: string | null;
        };
        category?: {
          id: string;
          title: string;
          slug: string;
          description: string | null;
          requiresVerification: boolean;
          gracePeriodHours: number | null;
        };
        address?: {
          id: string;
          countryCode: string;
          city: string;
          state: string;
          addressLine1: string;
          addressLine2: string | null;
          zip: string | null;
        } | null;
        files?: Array<{
          id: string;
          url: string;
          type: any;
          mimeType: string | null;
          sizeBytes: number | null;
          originalName: string | null;
          createdAt: Date;
        }>;
      };
    },
    includeExtended = false,
  ): any {
    const baseData = {
      id: v.id,
      status: v.status,
      submittedAt: v.submittedAt?.toISOString() ?? null,
      reviewedAt: v.reviewedAt?.toISOString() ?? null,
      rejectionReason: v.rejectionReason,
      createdAt: v.createdAt.toISOString(),
      verificationFile: v.verificationFile
        ? {
            id: v.verificationFile.id,
            url: v.verificationFile.url,
            mimeType: v.verificationFile.mimeType,
            originalName: v.verificationFile.originalName,
          }
        : null,
      requestedCategory: v.requestedCategory,
    };

    if (includeExtended && v.business.category) {
      return {
        ...baseData,
        business: {
          id: v.business.id,
          name: v.business.name,
          phone: v.business.phone ?? null,
          preferredContactMethod: v.business.preferredContactMethod ?? 'CALL',
          logo: v.business.logo
            ? {
                id: v.business.logo.id,
                url: v.business.logo.url,
                type: v.business.logo.type,
              }
            : null,
          owner: {
            email: v.business.owner.email,
            username: v.business.owner.username,
            phone: v.business.owner.phone ?? null,
          },
          category: {
            id: v.business.category.id,
            title: v.business.category.title,
            slug: v.business.category.slug,
            description: v.business.category.description,
            requiresVerification: v.business.category.requiresVerification,
            gracePeriodHours: v.business.category.gracePeriodHours,
          },
          address: v.business.address
            ? {
                id: v.business.address.id,
                countryCode: v.business.address.countryCode,
                city: v.business.address.city,
                state: v.business.address.state,
                addressLine1: v.business.address.addressLine1,
                addressLine2: v.business.address.addressLine2,
                zip: v.business.address.zip,
              }
            : null,
          files: (v.business.files || []).map((file) => ({
            id: file.id,
            url: file.url,
            type: file.type,
            mimeType: file.mimeType,
            sizeBytes: file.sizeBytes,
            originalName: file.originalName,
            createdAt: file.createdAt.toISOString(),
          })),
        },
      };
    }

    return {
      ...baseData,
      business: {
        id: v.business.id,
        name: v.business.name,
        phone: v.business.phone ?? null,
        preferredContactMethod: v.business.preferredContactMethod ?? 'CALL',
        logo: v.business.logo
          ? {
              id: v.business.logo.id,
              url: v.business.logo.url,
              type: v.business.logo.type,
            }
          : null,
        owner: {
          email: v.business.owner.email,
          username: v.business.owner.username,
          phone: v.business.owner.phone ?? null,
        },
      },
    };
  }

  async deactivateBusiness(businessId: string): Promise<DeactivateBusinessResponseDto> {
    // Find business by id
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
    });

    if (!business) {
      throw new NotFoundException('Business not found');
    }

    // Update status to SUSPENDED
    await this.prisma.business.update({
      where: { id: businessId },
      data: { status: BusinessStatus.SUSPENDED },
    });

    return {
      businessId,
      status: BusinessStatus.SUSPENDED,
    };
  }

  async activateBusiness(businessId: string): Promise<ActivateBusinessResponseDto> {
    // Load business with all required relations
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      include: {
        category: {
          select: {
            requiresVerification: true,
          },
        },
        verifications: {
          select: {
            status: true,
          },
        },
        owner: {
          select: {
            onboardingStep: true,
          },
        },
      },
    });

    if (!business) {
      throw new NotFoundException('Business not found');
    }

    // Precondition: business must be SUSPENDED
    if (business.status !== BusinessStatus.SUSPENDED) {
      throw new BadRequestException('Only suspended businesses can be activated');
    }

    // Calculate new status based on business logic
    let newStatus: BusinessStatus;

    if (business.category.requiresVerification) {
      // Category requires verification. An admin's waiver counts as an approved one.
      const hasApproved =
        business.verificationWaivedAt !== null ||
        business.verifications.some((v) => v.status === BusinessVerificationStatus.APPROVED);
      const hasPending = business.verifications.some(
        (v) => v.status === BusinessVerificationStatus.PENDING,
      );
      const hasResubmission = business.verifications.some(
        (v) => v.status === BusinessVerificationStatus.RESUBMISSION,
      );
      const hasRejected = business.verifications.some(
        (v) => v.status === BusinessVerificationStatus.REJECTED,
      );

      if (hasApproved) {
        newStatus = BusinessStatus.ACTIVE;
      } else if (hasPending) {
        newStatus = BusinessStatus.PENDING;
      } else if (hasResubmission) {
        newStatus = BusinessStatus.PENDING;
      } else if (hasRejected) {
        newStatus = BusinessStatus.REJECTED;
      } else {
        // No verifications at all
        newStatus = BusinessStatus.PENDING;
      }
    } else {
      // Category does not require verification
      const onboardingCompleted = business.owner.onboardingStep === null;

      if (onboardingCompleted) {
        newStatus = BusinessStatus.ACTIVE;
      } else {
        newStatus = BusinessStatus.PENDING;
      }
    }

    // Update business status
    await this.prisma.business.update({
      where: { id: businessId },
      data: { status: newStatus },
    });

    // A reactivated business matches needs again, including the ones posted while it was
    // suspended.
    if (newStatus === BusinessStatus.ACTIVE) {
      await this.notificationsService.queueBusinessRematch(businessId, { notifyNewMatches: false });
    }

    return {
      businessId,
      status: newStatus,
    };
  }

  async approveVerification(verificationId: string, adminUserId: string) {
    const result = await this.prisma.$transaction(async (tx) => {
      const verification = await tx.businessVerification.findUnique({
        where: { id: verificationId },
        include: {
          business: true,
        },
      });

      if (!verification) {
        throw new NotFoundException('Verification not found');
      }

      if (verification.status !== BusinessVerificationStatus.PENDING) {
        throw new BadRequestException('Only PENDING verification can be approved');
      }

      // 1. update verification
      await tx.businessVerification.update({
        where: { id: verificationId },
        data: {
          status: BusinessVerificationStatus.APPROVED,
          reviewedAt: new Date(),
          reviewedByAdminId: adminUserId ?? null,
          rejectionReason: null,
        },
      });

      // 2. calculate business status
      let finalBusinessStatus = verification.business.status;

      if (
        finalBusinessStatus === BusinessStatus.PENDING ||
        finalBusinessStatus === BusinessStatus.REJECTED
      ) {
        finalBusinessStatus = BusinessStatus.ACTIVE;

        await tx.business.update({
          where: { id: verification.businessId },
          data: { status: finalBusinessStatus },
        });
      }

      // 3. move the business to the category these documents were sent for
      const categoryMove = await this.applyRequestedCategories(tx, verification);

      const owner = await tx.user.findFirst({
        where: { id: verification.business.ownerUserId },
      });

      if (owner && owner.onboardingStep === 4) {
        await this.launchProgramService.activateBusinessIfNeeded(tx, verification.businessId);
        await tx.user.update({
          where: { id: owner.id },
          data: { onboardingStep: null },
        });
      }

      // 4. response
      return {
        verificationId: verification.id,
        verificationStatus: BusinessVerificationStatus.APPROVED,
        businessId: verification.businessId,
        businessStatus: finalBusinessStatus,
        requestedCategoryApplied: categoryMove?.applied ?? null,
        ownerUserId: verification.business.ownerUserId,
        movedToCategoryId: categoryMove?.changed ? verification.requestedCategoryId : null,
      };
    });

    const { ownerUserId, movedToCategoryId, ...response } = result;

    // Approval can be what activates the business. After the commit, like every dispatch.
    if (response.businessStatus === BusinessStatus.ACTIVE) {
      await this.notificationsService.queueBusinessRematch(
        response.businessId,
        movedToCategoryId
          ? // A move brings in the needs of the new categories, as the owner's own change does.
            { notifyNewMatches: true, notifyCategoryMatches: true }
          : // No pushes, like onboarding: approval is how most businesses finish it.
            { notifyNewMatches: false },
      );
    }

    await this.notifyVerificationApproved(ownerUserId, response, movedToCategoryId);

    return response;
  }

  /**
   * Applies the category a verification request was sent for, inside the approval: the owner
   * cannot move into a category that requires verification without an approved one, so the
   * move waits here.
   *
   * The request is validated again, since the category may have been hidden or the price
   * cleared since it was sent. One that no longer fits is skipped rather than failing the
   * approval: the documents are fine either way, and once approved the owner can move directly.
   */
  private async applyRequestedCategories(
    tx: Prisma.TransactionClient,
    verification: {
      id: string;
      requestedCategoryId: string | null;
      requestedAdditionalCategoryIds: string[];
      business: {
        id: string;
        categoryId: string;
        verificationGraceDeadlineAt: Date | null;
        price: number | null;
      };
    },
  ): Promise<{ applied: boolean; changed: boolean } | null> {
    const { requestedCategoryId, requestedAdditionalCategoryIds, business } = verification;
    if (requestedCategoryId === null) return null;

    try {
      await resolveRequestedCategories(
        tx,
        business,
        requestedCategoryId,
        requestedAdditionalCategoryIds,
      );
    } catch (error) {
      if (!(error instanceof BadRequestException)) throw error;
      this.logger.warn(
        `Verification ${verification.id} approved without its requested category ` +
          `${requestedCategoryId}: ${error.message}`,
      );
      return { applied: false, changed: false };
    }

    // The approval written above is what lets the business into the category.
    const change = await changeBusinessCategories(
      tx,
      business,
      requestedCategoryId,
      requestedAdditionalCategoryIds,
    );

    return { applied: true, changed: change.changed };
  }

  /** Tells the owner their documents were approved, and where the business moved if it did. */
  private async notifyVerificationApproved(
    ownerUserId: string,
    result: { verificationId: string; businessId: string },
    movedToCategoryId: string | null,
  ): Promise<void> {
    const movedTo = movedToCategoryId
      ? await this.prisma.category.findUnique({
          where: { id: movedToCategoryId },
          select: { title: true },
        })
      : null;

    // sendToUser swallows its own failures: a lost push must not fail an approval already made.
    await this.notificationsService.sendToUser({
      userId: ownerUserId,
      type: NotificationType.BUSINESS_VERIFICATION_APPROVED,
      data: {
        businessId: result.businessId,
        verificationId: result.verificationId,
        ...(movedToCategoryId && { categoryId: movedToCategoryId }),
      },
      ...(movedTo && {
        body: `Your business verification has been approved. Your business is now listed in ${movedTo.title}.`,
      }),
    });
  }

  async rejectVerification(verificationId: string, rejectionReason: string, adminUserId: string) {
    return this.prisma.$transaction(async (tx) => {
      const verification = await tx.businessVerification.findUnique({
        where: { id: verificationId },
        include: {
          business: {
            include: {
              category: true,
            },
          },
        },
      });

      if (!verification) {
        throw new NotFoundException('Verification not found');
      }

      if (verification.status !== BusinessVerificationStatus.PENDING) {
        throw new BadRequestException('Only PENDING verification can be rejected');
      }

      // 1. update verification
      await tx.businessVerification.update({
        where: { id: verificationId },
        data: {
          status: BusinessVerificationStatus.REJECTED,
          reviewedAt: new Date(),
          reviewedByAdminId: adminUserId ?? null,
          rejectionReason,
        },
      });

      const business = verification.business;
      const category = business.category;
      const now = new Date();

      let finalBusinessStatus = business.status;

      // 2. business status logic. A business whose verification an admin waived keeps its
      // status: rejecting documents it did not need takes nothing away from it.
      if (category.requiresVerification && business.verificationWaivedAt === null) {
        const hasGracePeriod =
          typeof category.gracePeriodHours === 'number' && category.gracePeriodHours > 0;

        if (!hasGracePeriod) {
          // mandatory verification without grace
          if (business.status !== BusinessStatus.SUSPENDED) {
            finalBusinessStatus = BusinessStatus.REJECTED;

            await tx.business.update({
              where: { id: business.id },
              data: { status: finalBusinessStatus },
            });
          }
        } else {
          // mandatory verification with grace
          const deadline = business.verificationGraceDeadlineAt;

          if (deadline && deadline < now) {
            if (business.status !== BusinessStatus.SUSPENDED) {
              finalBusinessStatus = BusinessStatus.REJECTED;

              await tx.business.update({
                where: { id: business.id },
                data: { status: finalBusinessStatus },
              });
            }
          }
          // grace active → do nothing
        }
      }
      // category does not require verification → do nothing

      // 3. response
      return {
        verificationId: verification.id,
        verificationStatus: BusinessVerificationStatus.REJECTED,
        businessId: business.id,
        businessStatus: finalBusinessStatus,
      };
    });
  }

  async requestResubmission(
    verificationId: string,
    resubmissionReason: string,
    adminUserId: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const verification = await tx.businessVerification.findUnique({
        where: { id: verificationId },
        include: {
          business: {
            select: {
              id: true,
              status: true,
            },
          },
        },
      });

      if (!verification) {
        throw new NotFoundException('Verification not found');
      }

      if (verification.status !== BusinessVerificationStatus.PENDING) {
        throw new BadRequestException('Only PENDING verification can be moved to RESUBMISSION');
      }

      // 1. update verification
      await tx.businessVerification.update({
        where: { id: verificationId },
        data: {
          status: BusinessVerificationStatus.RESUBMISSION,
          reviewedAt: new Date(),
          reviewedByAdminId: adminUserId ?? null,
          resubmissionReason,
        },
      });

      // 2. business status remains unchanged (waiting for resubmission)

      // 3. response
      return {
        verificationId: verification.id,
        verificationStatus: BusinessVerificationStatus.RESUBMISSION,
        businessId: verification.business.id,
        businessStatus: verification.business.status,
      };
    });
  }

  async approveBusinessVideo(
    videoId: string,
    adminUserId: string,
  ): Promise<AdminBusinessVideoActionResponseDto> {
    const updated = await this.prisma.businessVideo.updateMany({
      where: {
        id: videoId,
        status: BusinessVideoVerificationStatus.PENDING,
        processingStatus: VideoProcessingStatus.READY,
      },
      data: {
        status: BusinessVideoVerificationStatus.APPROVED,
        reviewedAt: new Date(),
        reviewedByAdminId: adminUserId,
        rejectionReason: null,
        resubmissionReason: null,
      },
    });

    if (updated.count === 0) {
      const video = await this.prisma.businessVideo.findUnique({
        where: { id: videoId },
      });

      if (!video) {
        throw new NotFoundException('Video not found');
      }

      if (video.processingStatus !== VideoProcessingStatus.READY) {
        throw new BadRequestException('Video is not ready for moderation');
      }

      throw new BadRequestException('Only PENDING video can be approved');
    }

    const video = await this.prisma.businessVideo.findUniqueOrThrow({
      where: { id: videoId },
    });

    return {
      videoId: video.id,
      status: BusinessVideoVerificationStatus.APPROVED,
      businessId: video.businessId,
    };
  }

  async rejectBusinessVideo(
    videoId: string,
    rejectionReason: string,
    adminUserId: string,
  ): Promise<AdminBusinessVideoActionResponseDto> {
    const updated = await this.prisma.businessVideo.updateMany({
      where: {
        id: videoId,
        status: BusinessVideoVerificationStatus.PENDING,
        processingStatus: VideoProcessingStatus.READY,
      },
      data: {
        status: BusinessVideoVerificationStatus.REJECTED,
        reviewedAt: new Date(),
        reviewedByAdminId: adminUserId,
        rejectionReason,
        resubmissionReason: null,
      },
    });

    if (updated.count === 0) {
      const video = await this.prisma.businessVideo.findUnique({
        where: { id: videoId },
      });

      if (!video) {
        throw new NotFoundException('Video not found');
      }

      if (video.processingStatus !== VideoProcessingStatus.READY) {
        throw new BadRequestException('Video is not ready for moderation');
      }

      throw new BadRequestException('Only PENDING video can be rejected');
    }

    const video = await this.prisma.businessVideo.findUniqueOrThrow({
      where: { id: videoId },
    });

    return {
      videoId: video.id,
      status: BusinessVideoVerificationStatus.REJECTED,
      businessId: video.businessId,
    };
  }

  async requestVideoResubmission(
    videoId: string,
    resubmissionReason: string,
    adminUserId: string,
  ): Promise<AdminBusinessVideoActionResponseDto> {
    const updated = await this.prisma.businessVideo.updateMany({
      where: {
        id: videoId,
        status: BusinessVideoVerificationStatus.PENDING,
        processingStatus: VideoProcessingStatus.READY,
      },
      data: {
        status: BusinessVideoVerificationStatus.RESUBMISSION,
        reviewedAt: new Date(),
        reviewedByAdminId: adminUserId,
        resubmissionReason,
        rejectionReason: null,
      },
    });

    if (updated.count === 0) {
      const video = await this.prisma.businessVideo.findUnique({
        where: { id: videoId },
      });

      if (!video) {
        throw new NotFoundException('Video not found');
      }

      if (video.processingStatus !== VideoProcessingStatus.READY) {
        throw new BadRequestException('Video is not ready for moderation');
      }

      throw new BadRequestException('Only PENDING video can be moved to RESUBMISSION');
    }

    const video = await this.prisma.businessVideo.findUniqueOrThrow({
      where: { id: videoId },
    });

    return {
      videoId: video.id,
      status: BusinessVideoVerificationStatus.RESUBMISSION,
      businessId: video.businessId,
    };
  }

  // =========================================================================
  // Admin Need Actions
  // =========================================================================

  /**
   * Reassign a need to a different category.
   * Valid from any status — the category can be wrong even on a completed need.
   * Records { fromCategoryId, fromCategoryTitle, toCategoryId, toCategoryTitle } in meta.
   */
  async adminCorrectNeedCategory(
    needId: string,
    categoryId: string,
    adminUserId: string,
  ): Promise<AdminNeedActionResponseDto> {
    return this.prisma.$transaction(async (tx) => {
      const need = await tx.need.findUnique({
        where: { id: needId },
        select: { status: true, categoryId: true, category: { select: { title: true } } },
      });

      if (!need) throw new NotFoundException('Need not found');

      const toCategory = await tx.category.findUnique({
        where: { id: categoryId },
        select: { id: true, title: true },
      });

      if (!toCategory) throw new BadRequestException('Category not found');

      if (need.categoryId === categoryId) {
        throw new BadRequestException('The need is already in this category');
      }

      await tx.need.update({
        where: { id: needId },
        data: { categoryId },
      });

      const auditLog = await tx.needAuditLog.create({
        data: {
          needId,
          adminUserId,
          action: NeedAdminAction.CORRECT_CATEGORY,
          meta: {
            fromCategoryId: need.categoryId,
            fromCategoryTitle: need.category.title,
            toCategoryId: toCategory.id,
            toCategoryTitle: toCategory.title,
          },
        },
      });

      return {
        needId,
        action: NeedAdminAction.CORRECT_CATEGORY,
        status: need.status,
        auditedAt: auditLog.createdAt.toISOString(),
      };
    });
  }

  /**
   * Re-queue the `need-created-dispatch` job so matching runs again.
   * Only valid when the need is still in an active-for-matching status (OPEN or MATCHED).
   * History in NeedNotificationDelivery is preserved (append-only).
   */
  async adminRerunMatching(
    needId: string,
    adminUserId: string,
  ): Promise<AdminNeedActionResponseDto> {
    const need = await this.prisma.need.findUnique({
      where: { id: needId },
      select: { status: true, lat: true, lng: true, categoryId: true, userId: true },
    });

    if (!need) throw new NotFoundException('Need not found');

    if (!ADMIN_REMATCHABLE_STATUSES.includes(need.status)) {
      throw new BadRequestException(
        `Matching can only be re-run when the need is OPEN or MATCHED. Current status: ${need.status}`,
      );
    }

    await this.notificationsService.sendNeedCreatedNotification({
      needId,
      lat: need.lat,
      lng: need.lng,
      categoryId: need.categoryId,
      authorUserId: need.userId,
    });

    const auditLog = await this.prisma.needAuditLog.create({
      data: {
        needId,
        adminUserId,
        action: NeedAdminAction.RERUN_MATCHING,
        meta: Prisma.DbNull,
      },
    });

    return {
      needId,
      action: NeedAdminAction.RERUN_MATCHING,
      status: need.status,
      auditedAt: auditLog.createdAt.toISOString(),
    };
  }

  /**
   * Re-send push notifications to all businesses already linked to this need via
   * NeedNotificationDelivery. Does NOT re-run matching — only sends to the existing recipient list.
   *
   * Re-queues the same `need-created-dispatch` job; the processor is responsible for
   * deciding what to do with existing delivery rows.
   */
  async adminResendNotifications(
    needId: string,
    adminUserId: string,
  ): Promise<AdminNeedActionResponseDto> {
    const need = await this.prisma.need.findUnique({
      where: { id: needId },
      select: { status: true, lat: true, lng: true, categoryId: true, userId: true },
    });

    if (!need) throw new NotFoundException('Need not found');

    if (!ADMIN_REMATCHABLE_STATUSES.includes(need.status)) {
      throw new BadRequestException(
        `Notifications can only be resent when the need is OPEN or MATCHED. Current status: ${need.status}`,
      );
    }

    await this.notificationsService.sendNeedCreatedNotification({
      needId,
      lat: need.lat,
      lng: need.lng,
      categoryId: need.categoryId,
      authorUserId: need.userId,
    });

    const auditLog = await this.prisma.needAuditLog.create({
      data: {
        needId,
        adminUserId,
        action: NeedAdminAction.RESEND_NOTIFICATIONS,
        meta: Prisma.DbNull,
      },
    });

    return {
      needId,
      action: NeedAdminAction.RESEND_NOTIFICATIONS,
      status: need.status,
      auditedAt: auditLog.createdAt.toISOString(),
    };
  }

  /**
   * Force-close a need (sets status → COMPLETED).
   * Valid from any non-terminal, non-expired status.
   */
  async adminCloseNeed(
    needId: string,
    adminUserId: string,
    reason?: string,
  ): Promise<AdminNeedActionResponseDto> {
    return this.prisma.$transaction(async (tx) => {
      const need = await tx.need.findUnique({
        where: { id: needId },
        select: { status: true },
      });

      if (!need) throw new NotFoundException('Need not found');

      if (!ADMIN_CLOSEABLE_STATUSES.includes(need.status)) {
        throw new BadRequestException(
          `Need cannot be closed from status ${need.status}. It must be OPEN, MATCHED, BUSINESS_RESPONDED or IN_PROGRESS.`,
        );
      }

      await tx.need.update({
        where: { id: needId },
        data: { status: NeedStatus.COMPLETED, closedAt: new Date() },
      });

      const auditLog = await tx.needAuditLog.create({
        data: {
          needId,
          adminUserId,
          action: NeedAdminAction.CLOSE,
          meta: reason ? { reason } : Prisma.DbNull,
        },
      });

      return {
        needId,
        action: NeedAdminAction.CLOSE,
        status: NeedStatus.COMPLETED,
        auditedAt: auditLog.createdAt.toISOString(),
      };
    });
  }

  /**
   * Admin-cancel a need (sets status → CANCELLED, rejects all active offers).
   */
  async adminCancelNeed(
    needId: string,
    adminUserId: string,
    reason?: string,
  ): Promise<AdminNeedActionResponseDto> {
    return this.prisma.$transaction(async (tx) => {
      const need = await tx.need.findUnique({
        where: { id: needId },
        select: { status: true },
      });

      if (!need) throw new NotFoundException('Need not found');

      if (!ADMIN_CLOSEABLE_STATUSES.includes(need.status)) {
        throw new BadRequestException(
          `Need cannot be cancelled from status ${need.status}. It must be OPEN, MATCHED, BUSINESS_RESPONDED or IN_PROGRESS.`,
        );
      }

      await tx.need.update({
        where: { id: needId },
        data: { status: NeedStatus.CANCELLED, closedAt: new Date() },
      });

      // Reject all outstanding offers so businesses don't see stale open offers.
      await tx.offer.updateMany({
        where: { needId, status: OfferStatus.ACTIVE },
        data: { status: OfferStatus.REJECTED },
      });

      const auditLog = await tx.needAuditLog.create({
        data: {
          needId,
          adminUserId,
          action: NeedAdminAction.CANCEL,
          meta: reason ? { reason } : Prisma.DbNull,
        },
      });

      return {
        needId,
        action: NeedAdminAction.CANCEL,
        status: NeedStatus.CANCELLED,
        auditedAt: auditLog.createdAt.toISOString(),
      };
    });
  }

  /**
   * Transition a need to ARCHIVED status and append an ARCHIVE audit entry.
   * Only valid for terminal needs: COMPLETED, CANCELLED, EXPIRED (or idempotent if already ARCHIVED).
   */
  async adminArchiveNeed(
    needId: string,
    adminUserId: string,
    reason?: string,
  ): Promise<AdminNeedActionResponseDto> {
    return this.prisma.$transaction(async (tx) => {
      const need = await tx.need.findUnique({
        where: { id: needId },
        select: { status: true },
      });

      if (!need) throw new NotFoundException('Need not found');

      if (
        !ADMIN_ARCHIVEABLE_STATUSES.includes(need.status) &&
        need.status !== NeedStatus.ARCHIVED
      ) {
        throw new BadRequestException(
          `Only completed, cancelled or expired needs can be archived. Current status: ${need.status}`,
        );
      }

      const previousStatus = need.status;

      // If already ARCHIVED this is idempotent — just record the audit log.
      //
      // No `closedAt` here on purpose: archiving only follows COMPLETED, CANCELLED or EXPIRED
      // (see the guard above), so the need stopped being reachable long before, and stamping it
      // again would push the window past the point where businesses could still see it.
      if (need.status !== NeedStatus.ARCHIVED) {
        await tx.need.update({
          where: { id: needId },
          data: { status: NeedStatus.ARCHIVED },
        });
      }

      const auditLog = await tx.needAuditLog.create({
        data: {
          needId,
          adminUserId,
          action: NeedAdminAction.ARCHIVE,
          meta: {
            previousStatus,
            ...(reason ? { reason } : {}),
          },
        },
      });

      return {
        needId,
        action: NeedAdminAction.ARCHIVE,
        status: NeedStatus.ARCHIVED,
        auditedAt: auditLog.createdAt.toISOString(),
      };
    });
  }

  /**
   * Restore a need from ARCHIVED status back to its previous status (or COMPLETED) and append an UNARCHIVE audit entry.
   */
  async adminUnarchiveNeed(
    needId: string,
    adminUserId: string,
    reason?: string,
  ): Promise<AdminNeedActionResponseDto> {
    return this.prisma.$transaction(async (tx) => {
      const need = await tx.need.findUnique({
        where: { id: needId },
        select: { status: true },
      });

      if (!need) throw new NotFoundException('Need not found');

      if (need.status !== NeedStatus.ARCHIVED) {
        throw new BadRequestException(
          `Only archived needs can be unarchived. Current status: ${need.status}`,
        );
      }

      // Find the last ARCHIVE action for this need to know which status to restore to
      const lastArchiveLog = await tx.needAuditLog.findFirst({
        where: {
          needId,
          action: NeedAdminAction.ARCHIVE,
        },
        orderBy: { createdAt: 'desc' },
      });

      let targetStatus: NeedStatus = NeedStatus.COMPLETED;
      if (lastArchiveLog && lastArchiveLog.meta && typeof lastArchiveLog.meta === 'object') {
        const prev = (lastArchiveLog.meta as { previousStatus?: string }).previousStatus;
        if (
          prev &&
          Object.values(NeedStatus).includes(prev as NeedStatus) &&
          prev !== NeedStatus.ARCHIVED
        ) {
          targetStatus = prev as NeedStatus;
        }
      }

      await tx.need.update({
        where: { id: needId },
        data: { status: targetStatus },
      });

      const auditLog = await tx.needAuditLog.create({
        data: {
          needId,
          adminUserId,
          action: NeedAdminAction.UNARCHIVE,
          meta: {
            restoredStatus: targetStatus,
            previousStatus: NeedStatus.ARCHIVED,
            ...(reason ? { reason } : {}),
          },
        },
      });

      return {
        needId,
        action: NeedAdminAction.UNARCHIVE,
        status: targetStatus,
        auditedAt: auditLog.createdAt.toISOString(),
      };
    });
  }

  /**
   * Return the full audit log for one need, newest-first, cursor-paginated.
   */
  async adminGetNeedAuditLog(
    needId: string,
    limit = 50,
    cursor?: string,
  ): Promise<AdminNeedAuditLogResponseDto> {
    // Confirm the need exists so we 404 on a bad ID rather than returning an empty list.
    const need = await this.prisma.need.findUnique({
      where: { id: needId },
      select: { id: true },
    });

    if (!need) throw new NotFoundException('Need not found');

    const safeLimit = Math.min(limit, 100);

    let cursorCondition: Prisma.NeedAuditLogWhereInput = {};
    if (cursor) {
      const decoded = decodeAdminCursor(cursor);
      cursorCondition = {
        OR: [
          { createdAt: { lt: new Date(decoded.createdAt) } },
          { createdAt: new Date(decoded.createdAt), id: { lt: decoded.id } },
        ],
      };
    }

    const rows = await this.prisma.needAuditLog.findMany({
      where: { AND: [{ needId }, cursorCondition] },
      take: safeLimit + 1,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        needId: true,
        adminUserId: true,
        adminUser: {
          select: {
            id: true,
            username: true,
            email: true,
          },
        },
        action: true,
        meta: true,
        createdAt: true,
      },
    });

    const hasNextPage = rows.length > safeLimit;
    const items = hasNextPage ? rows.slice(0, safeLimit) : rows;

    let nextCursor: string | null = null;
    if (hasNextPage && items.length > 0) {
      const last = items[items.length - 1];
      nextCursor = encodeAdminCursor({
        createdAt: last.createdAt.toISOString(),
        id: last.id,
      });
    }

    const mapped: AdminNeedAuditLogItemDto[] = items.map((row) => ({
      id: row.id,
      needId: row.needId,
      adminUserId: row.adminUserId,
      adminName: row.adminUser?.username || row.adminUser?.email || null,
      adminEmail: row.adminUser?.email || null,
      action: row.action,
      meta: row.meta as Record<string, unknown> | null,
      createdAt: row.createdAt.toISOString(),
    }));

    return {
      items: mapped,
      meta: { nextCursor, hasNextPage },
    };
  }
}
