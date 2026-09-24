import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import {
  NeedStatus,
  NeedUrgency,
  NotificationType,
  OfferStatus,
  Prisma,
  ServiceAreaType,
  UserRole,
} from '@prisma/client';

import { NeedUnavailableReason } from '../../src/modules/needs/need-availability';
import { NEED_ACTIVE_STATUSES } from '../../src/modules/needs/need-status.constants';
import { NeedService } from '../../src/modules/needs/need.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { PrismaService } from '../../src/prisma/prisma.service';

/** A nested `Prisma.Sql` fragment's text with `?` placeholders, or `?` for a bound value. */
const sqlText = (value: unknown): string =>
  typeof value === 'object' && value !== null && 'strings' in value
    ? (value as { strings: string[] }).strings.join('?')
    : '?';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const makePrismaError = (code: string) =>
  Object.assign(new Prisma.PrismaClientKnownRequestError('error', { code, clientVersion: '0' }), {
    code,
  });

const NEED_ID = 'need-uuid-1';
const USER_ID = 'user-uuid-1';
const OTHER_USER_ID = 'user-uuid-2';
const CATEGORY_ID = 'cat-uuid-1';
const BUSINESS_ID = 'biz-uuid-1';
const EXPIRES_AT = new Date('2026-04-08T10:00:00.000Z');
const CREATED_AT = new Date('2026-04-07T10:00:00.000Z');
const UPDATED_AT = new Date('2026-04-07T10:00:00.000Z');

const makeCategoryRow = () => ({
  id: CATEGORY_ID,
  title: 'Plumbing',
  slug: 'plumbing',
  description: 'Plumbing services',
  imageUrl: null,
  bgColor: null,
  requiresVerification: false,
  gracePeriodHours: 0,
});

const makeNeedRow = (overrides = {}) => ({
  id: NEED_ID,
  userId: USER_ID,
  categoryId: CATEGORY_ID,
  description: 'I need a plumber to fix a leaking pipe under my kitchen sink.',
  price: 15000,
  urgency: NeedUrgency.MEDIUM,
  lat: 51.5074,
  lng: -0.1278,
  status: NeedStatus.OPEN,
  selectedOfferId: null,
  expiresAt: EXPIRES_AT,
  createdAt: CREATED_AT,
  updatedAt: UPDATED_AT,
  _count: { offers: 0 },
  ...overrides,
});

/**
 * `getNeedById` re-reads the need's availability for the looking business, so the business row
 * now carries a service area and the raw availability query has to answer.
 */
/** A completed need whose accepted offer came from BUSINESS_ID — the reviewable case. */
const makeReviewableNeedRow = (overrides = {}) =>
  makeNeedRow({
    status: NeedStatus.COMPLETED,
    selectedOfferId: 'offer-uuid-1',
    selectedOffer: {
      businessId: BUSINESS_ID,
      business: { name: 'Quick Fix Plumbing', logo: { url: 'https://cdn.test/logo.png' } },
    },
    review: null,
    ...overrides,
  });

const makeBusinessRow = (overrides = {}) => ({
  id: BUSINESS_ID,
  serviceAreaType: ServiceAreaType.RADIUS,
  serviceRadiusKm: 20,
  location: { lat: 51.5074, lng: -0.1278 },
  ...overrides,
});

// Far-future expiry on purpose: the availability check compares against the real clock, so a
// fixture frozen in the past would read as expired no matter what the test is about.
const AVAILABLE_UNTIL = new Date('2099-01-01T00:00:00.000Z');

const makeAvailabilityRow = (overrides = {}) => ({
  id: NEED_ID,
  status: NeedStatus.OPEN,
  expiresAt: AVAILABLE_UNTIL,
  withinServiceArea: true,
  offersService: true,
  hasOffer: false,
  wasNotified: false,
  wasViewed: false,
  ...overrides,
});

const makeNeedDto = (overrides = {}) => ({
  categoryId: CATEGORY_ID,
  description: 'I need a plumber to fix a leaking pipe under my kitchen sink.',
  price: 15000,
  urgency: NeedUrgency.MEDIUM,
  lat: 51.5074,
  lng: -0.1278,
  ...overrides,
});

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describe('NeedService', () => {
  let service: NeedService;
  let prisma: {
    $transaction: jest.Mock;
    $queryRaw: jest.Mock;
    need: {
      create: jest.Mock;
      findMany: jest.Mock;
      findFirst: jest.Mock;
      findUnique: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
      count: jest.Mock;
    };
    offer: { updateMany: jest.Mock; findFirst: jest.Mock; count: jest.Mock };
    location: { findUnique: jest.Mock };
    business: { findUnique: jest.Mock };
    category: { findUnique: jest.Mock; findUniqueOrThrow: jest.Mock; findMany: jest.Mock };
    needView: { upsert: jest.Mock };
    businessNeedResponse: { findUnique: jest.Mock };
  };
  let notificationsService: { sendNeedCreatedNotification: jest.Mock; sendToUser: jest.Mock };

  const setupTransaction = () => {
    prisma.$transaction.mockImplementation((cb: (tx: typeof prisma) => Promise<unknown>) =>
      cb(prisma),
    );
  };

  beforeEach(async () => {
    prisma = {
      $transaction: jest.fn(),
      $queryRaw: jest.fn(),
      need: {
        create: jest.fn(),
        findMany: jest.fn(),
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        count: jest.fn(),
      },
      offer: { updateMany: jest.fn(), findFirst: jest.fn(), count: jest.fn() },
      location: { findUnique: jest.fn() },
      business: { findUnique: jest.fn() },
      category: { findUnique: jest.fn(), findUniqueOrThrow: jest.fn(), findMany: jest.fn() },
      needView: { upsert: jest.fn() },
      businessNeedResponse: { findUnique: jest.fn().mockResolvedValue(null) },
    };

    notificationsService = {
      sendNeedCreatedNotification: jest.fn().mockResolvedValue(undefined),
      sendToUser: jest.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NeedService,
        { provide: PrismaService, useValue: prisma },
        { provide: NotificationsService, useValue: notificationsService },
        {
          provide: ConfigService,
          useValue: { get: (_key: string, fallback?: string) => fallback },
        },
      ],
    }).compile();

    service = module.get<NeedService>(NeedService);
    setupTransaction();
    prisma.need.count.mockResolvedValue(0);
    prisma.business.findUnique.mockResolvedValue(null);
    prisma.category.findUnique.mockResolvedValue({ isSelectable: true });
    prisma.category.findUniqueOrThrow.mockResolvedValue(makeCategoryRow());
    prisma.category.findMany.mockResolvedValue([makeCategoryRow()]);
  });

  // ── createNeed ────────────────────────────────────────────────────────────

  describe('createNeed', () => {
    it('should create need with explicit lat/lng', async () => {
      const need = makeNeedRow();
      prisma.need.create.mockResolvedValue(need);

      const result = await service.createNeed(USER_ID, makeNeedDto());

      expect(result.id).toBe(NEED_ID);
      expect(result.status).toBe(NeedStatus.OPEN);
      expect(prisma.need.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            userId: USER_ID,
            categoryId: CATEGORY_ID,
            lat: 51.5074,
            lng: -0.1278,
            status: NeedStatus.OPEN,
          }),
        }),
      );
    });

    it('should set expiresAt to +24h from now', async () => {
      const now = Date.now();
      prisma.need.create.mockResolvedValue(makeNeedRow());

      await service.createNeed(USER_ID, makeNeedDto());

      const { expiresAt } = prisma.need.create.mock.calls[0][0].data as { expiresAt: Date };
      const diff = expiresAt.getTime() - now;
      expect(diff).toBeGreaterThanOrEqual(24 * 60 * 60 * 1000 - 100);
      expect(diff).toBeLessThanOrEqual(24 * 60 * 60 * 1000 + 100);
    });

    it('should fallback to profile location when lat/lng not provided', async () => {
      const need = makeNeedRow();
      prisma.location.findUnique.mockResolvedValue({ lat: 48.8566, lng: 2.3522 });
      prisma.need.create.mockResolvedValue(need);

      await service.createNeed(USER_ID, makeNeedDto({ lat: undefined, lng: undefined }));

      expect(prisma.location.findUnique).toHaveBeenCalledWith({
        where: { userId: USER_ID },
        select: { lat: true, lng: true },
      });
      expect(prisma.need.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ lat: 48.8566, lng: 2.3522 }),
        }),
      );
    });

    it('should throw BadRequestException if no lat/lng and no profile location', async () => {
      prisma.location.findUnique.mockResolvedValue(null);

      await expect(
        service.createNeed(USER_ID, makeNeedDto({ lat: undefined, lng: undefined })),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException if lat provided without lng', async () => {
      await expect(service.createNeed(USER_ID, makeNeedDto({ lng: undefined }))).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should throw BadRequestException if lng provided without lat', async () => {
      await expect(service.createNeed(USER_ID, makeNeedDto({ lat: undefined }))).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should throw BadRequestException for invalid categoryId (P2003)', async () => {
      prisma.need.create.mockRejectedValue(makePrismaError('P2003'));

      await expect(service.createNeed(USER_ID, makeNeedDto())).rejects.toThrow(BadRequestException);
    });

    it('should check only that the category is selectable, not that it has no children', async () => {
      prisma.need.create.mockResolvedValue(makeNeedRow());

      await service.createNeed(USER_ID, makeNeedDto());

      expect(prisma.category.findUnique).toHaveBeenCalledWith({
        where: { id: CATEGORY_ID },
        select: { isSelectable: true },
      });
      expect(prisma.need.create).toHaveBeenCalled();
    });

    it('should reject a category that does not exist before creating anything', async () => {
      prisma.category.findUnique.mockResolvedValue(null);

      await expect(service.createNeed(USER_ID, makeNeedDto())).rejects.toThrow(
        'Invalid categoryId',
      );
      expect(prisma.need.create).not.toHaveBeenCalled();
    });

    it('should reject a category withdrawn from selection', async () => {
      prisma.category.findUnique.mockResolvedValue({ isSelectable: false });

      await expect(service.createNeed(USER_ID, makeNeedDto())).rejects.toThrow(
        'Category is not available for selection',
      );
      expect(prisma.need.create).not.toHaveBeenCalled();
    });

    it('should rethrow unknown errors', async () => {
      prisma.need.create.mockRejectedValue(new Error('db crash'));

      await expect(service.createNeed(USER_ID, makeNeedDto())).rejects.toThrow('db crash');
    });

    it('should fire-and-forget sendNeedCreatedNotification after create', async () => {
      const need = makeNeedRow();
      prisma.need.create.mockResolvedValue(need);

      const result = await service.createNeed(USER_ID, makeNeedDto());

      expect(notificationsService.sendNeedCreatedNotification).toHaveBeenCalledWith({
        needId: need.id,
        authorUserId: USER_ID,
        lat: need.lat,
        lng: need.lng,
        categoryId: need.categoryId,
      });
      expect(result.id).toBe(NEED_ID);
    });

    it('should return the created need even if notification throws', async () => {
      prisma.need.create.mockResolvedValue(makeNeedRow());
      notificationsService.sendNeedCreatedNotification.mockRejectedValue(new Error('push failed'));

      const result = await service.createNeed(USER_ID, makeNeedDto());
      expect(result.id).toBe(NEED_ID);
    });

    it('should map expiresAt to ISO string in response', async () => {
      prisma.need.create.mockResolvedValue(makeNeedRow({ expiresAt: EXPIRES_AT }));

      const result = await service.createNeed(USER_ID, makeNeedDto());

      expect(result.expiresAt).toBe(EXPIRES_AT.toISOString());
    });

    it('should throw BadRequestException when open needs limit is reached', async () => {
      prisma.need.count.mockResolvedValue(5);

      await expect(service.createNeed(USER_ID, makeNeedDto())).rejects.toThrow(BadRequestException);
      expect(prisma.need.create).not.toHaveBeenCalled();
    });
  });

  // ── getMyNeeds ────────────────────────────────────────────────────────────

  describe('getMyNeeds', () => {
    it('should return paginated needs without cursor', async () => {
      const needs = [makeNeedRow({ id: 'n1' }), makeNeedRow({ id: 'n2' })];
      prisma.need.findMany.mockResolvedValue(needs);

      const result = await service.getMyNeeds(USER_ID, { limit: 10 });

      expect(result.data).toHaveLength(2);
      expect(result.meta.hasNextPage).toBe(false);
      expect(result.meta.nextCursor).toBeNull();
    });

    it('should set hasNextPage and nextCursor when more items exist', async () => {
      const needs = Array.from({ length: 11 }, (_, i) =>
        makeNeedRow({ id: `n${i}`, createdAt: new Date(Date.now() - i * 1000) }),
      );
      prisma.need.findMany.mockResolvedValue(needs);

      const result = await service.getMyNeeds(USER_ID, { limit: 10 });

      expect(result.data).toHaveLength(10);
      expect(result.meta.hasNextPage).toBe(true);
      expect(result.meta.nextCursor).not.toBeNull();
    });

    it('should filter by status when provided', async () => {
      prisma.need.findMany.mockResolvedValue([]);

      await service.getMyNeeds(USER_ID, { status: [NeedStatus.CANCELLED] });

      expect(prisma.need.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ status: { in: [NeedStatus.CANCELLED] } }),
        }),
      );
    });

    it('should filter by several statuses at once', async () => {
      prisma.need.findMany.mockResolvedValue([]);

      await service.getMyNeeds(USER_ID, { status: [...NEED_ACTIVE_STATUSES] });

      expect(prisma.need.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: {
              in: [NeedStatus.OPEN, NeedStatus.MATCHED, NeedStatus.BUSINESS_RESPONDED],
            },
          }),
        }),
      );
    });

    it('should not filter by status when not provided', async () => {
      prisma.need.findMany.mockResolvedValue([]);

      await service.getMyNeeds(USER_ID, {});

      expect(prisma.need.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { userId: USER_ID } }),
      );
    });

    it('should return empty list when no needs found', async () => {
      prisma.need.findMany.mockResolvedValue([]);

      const result = await service.getMyNeeds(USER_ID, {});

      expect(result.data).toHaveLength(0);
      expect(result.meta.hasNextPage).toBe(false);
    });
  });

  // ── getNeedById ───────────────────────────────────────────────────────────

  describe('getNeedById', () => {
    describe('END_USER', () => {
      it('should return own need', async () => {
        prisma.need.findUnique.mockResolvedValue(makeNeedRow());

        const result = await service.getNeedById(USER_ID, UserRole.END_USER, NEED_ID);

        expect(result.id).toBe(NEED_ID);
      });

      it('should throw NotFoundException for another user need', async () => {
        prisma.need.findUnique.mockResolvedValue(makeNeedRow({ userId: OTHER_USER_ID }));

        await expect(service.getNeedById(USER_ID, UserRole.END_USER, NEED_ID)).rejects.toThrow(
          NotFoundException,
        );
      });

      it('should throw NotFoundException when need not found', async () => {
        prisma.need.findUnique.mockResolvedValue(null);

        await expect(service.getNeedById(USER_ID, UserRole.END_USER, NEED_ID)).rejects.toThrow(
          NotFoundException,
        );
      });
    });

    describe('BUSINESS_OWNER', () => {
      it('should return OPEN need', async () => {
        prisma.need.findUnique.mockResolvedValue(makeNeedRow({ status: NeedStatus.OPEN }));

        const result = await service.getNeedById(USER_ID, UserRole.BUSINESS_OWNER, NEED_ID);

        expect(result.id).toBe(NEED_ID);
      });

      it('should throw NotFoundException for IN_PROGRESS need', async () => {
        prisma.need.findUnique.mockResolvedValue(makeNeedRow({ status: NeedStatus.IN_PROGRESS }));

        await expect(
          service.getNeedById(USER_ID, UserRole.BUSINESS_OWNER, NEED_ID),
        ).rejects.toThrow(NotFoundException);
      });

      it('should throw NotFoundException for CANCELLED need', async () => {
        prisma.need.findUnique.mockResolvedValue(makeNeedRow({ status: NeedStatus.CANCELLED }));

        await expect(
          service.getNeedById(USER_ID, UserRole.BUSINESS_OWNER, NEED_ID),
        ).rejects.toThrow(NotFoundException);
      });

      it('should throw NotFoundException for EXPIRED need', async () => {
        prisma.need.findUnique.mockResolvedValue(makeNeedRow({ status: NeedStatus.EXPIRED }));

        await expect(
          service.getNeedById(USER_ID, UserRole.BUSINESS_OWNER, NEED_ID),
        ).rejects.toThrow(NotFoundException);
      });

      it('should throw NotFoundException when need not found', async () => {
        prisma.need.findUnique.mockResolvedValue(null);

        await expect(
          service.getNeedById(USER_ID, UserRole.BUSINESS_OWNER, NEED_ID),
        ).rejects.toThrow(NotFoundException);
      });
    });

    // A business that shrank its radius still holds yesterday's push. Opening it has to explain
    // what happened rather than 404, which would read as "this need never existed".
    describe('availability for the looking business', () => {
      beforeEach(() => {
        prisma.need.findUnique.mockResolvedValue(makeNeedRow({ status: NeedStatus.OPEN }));
        prisma.business.findUnique.mockResolvedValue(makeBusinessRow());
        prisma.offer.findFirst.mockResolvedValue(null);
        prisma.needView.upsert.mockResolvedValue({});
      });

      it('should report an available need as available', async () => {
        prisma.$queryRaw.mockResolvedValue([makeAvailabilityRow()]);

        const result = await service.getNeedById(USER_ID, UserRole.BUSINESS_OWNER, NEED_ID);

        expect(result.availability).toEqual({ isAvailable: true, reason: null, message: null });
      });

      it('should return a need outside the new radius with an explanation, not a 404', async () => {
        prisma.$queryRaw.mockResolvedValue([
          makeAvailabilityRow({ withinServiceArea: false, wasNotified: true }),
        ]);

        const result = await service.getNeedById(USER_ID, UserRole.BUSINESS_OWNER, NEED_ID);

        expect(result.id).toBe(NEED_ID);
        expect(result.availability).toMatchObject({
          isAvailable: false,
          reason: NeedUnavailableReason.OUT_OF_SERVICE_AREA,
        });
        expect(result.availability?.message).toMatch(/expired/i);
        expect(result.availability?.message).toMatch(/service area/i);
      });

      it('should still 404 a need outside the radius that the business was never told about', async () => {
        prisma.$queryRaw.mockResolvedValue([
          makeAvailabilityRow({ withinServiceArea: false, wasNotified: false }),
        ]);

        await expect(
          service.getNeedById(USER_ID, UserRole.BUSINESS_OWNER, NEED_ID),
        ).rejects.toThrow(NotFoundException);
      });

      it('should not record a view for a need it refuses to show', async () => {
        prisma.$queryRaw.mockResolvedValue([
          makeAvailabilityRow({ withinServiceArea: false, wasNotified: false }),
        ]);

        await expect(
          service.getNeedById(USER_ID, UserRole.BUSINESS_OWNER, NEED_ID),
        ).rejects.toThrow(NotFoundException);

        expect(prisma.needView.upsert).not.toHaveBeenCalled();
      });

      it('should show an expired need the business was notified about', async () => {
        prisma.$queryRaw.mockResolvedValue([
          makeAvailabilityRow({ status: NeedStatus.EXPIRED, wasNotified: true }),
        ]);

        const result = await service.getNeedById(USER_ID, UserRole.BUSINESS_OWNER, NEED_ID);

        expect(result.availability).toMatchObject({
          isAvailable: false,
          reason: NeedUnavailableReason.EXPIRED,
        });
      });

      it('should leave availability null for the need owner', async () => {
        prisma.need.findUnique.mockResolvedValue(makeNeedRow());

        const result = await service.getNeedById(USER_ID, UserRole.END_USER, NEED_ID);

        expect(result.availability).toBeNull();
      });

      it('should leave availability null for an owner with no business', async () => {
        prisma.business.findUnique.mockResolvedValue(null);

        const result = await service.getNeedById(USER_ID, UserRole.BUSINESS_OWNER, NEED_ID);

        expect(result.availability).toBeNull();
        expect(prisma.$queryRaw).not.toHaveBeenCalled();
      });
    });

    // The view is recorded fire-and-forget, so assertions run after pending microtasks flush.
    describe('need view telemetry', () => {
      const flush = () => new Promise((resolve) => setImmediate(resolve));

      it('should record the view once when a business owner opens a need', async () => {
        prisma.need.findUnique.mockResolvedValue(makeNeedRow({ status: NeedStatus.OPEN }));
        prisma.business.findUnique.mockResolvedValue(makeBusinessRow());
        prisma.$queryRaw.mockResolvedValue([makeAvailabilityRow()]);
        prisma.offer.findFirst.mockResolvedValue(null);
        prisma.needView.upsert.mockResolvedValue({});

        await service.getNeedById(USER_ID, UserRole.BUSINESS_OWNER, NEED_ID);
        await flush();

        expect(prisma.needView.upsert).toHaveBeenCalledWith({
          where: { needId_businessId: { needId: NEED_ID, businessId: BUSINESS_ID } },
          create: { needId: NEED_ID, businessId: BUSINESS_ID },
          update: {},
        });
      });

      it('should not record a view when an end user opens their own need', async () => {
        prisma.need.findUnique.mockResolvedValue(makeNeedRow());

        await service.getNeedById(USER_ID, UserRole.END_USER, NEED_ID);
        await flush();

        expect(prisma.needView.upsert).not.toHaveBeenCalled();
      });

      it('should not record a view when the owner has no business', async () => {
        prisma.need.findUnique.mockResolvedValue(makeNeedRow({ status: NeedStatus.OPEN }));
        prisma.business.findUnique.mockResolvedValue(null);

        await service.getNeedById(USER_ID, UserRole.BUSINESS_OWNER, NEED_ID);
        await flush();

        expect(prisma.needView.upsert).not.toHaveBeenCalled();
      });

      it('should still return the need when recording the view fails', async () => {
        prisma.need.findUnique.mockResolvedValue(makeNeedRow({ status: NeedStatus.OPEN }));
        prisma.business.findUnique.mockResolvedValue(makeBusinessRow());
        prisma.$queryRaw.mockResolvedValue([makeAvailabilityRow()]);
        prisma.offer.findFirst.mockResolvedValue(null);
        prisma.needView.upsert.mockRejectedValue(new Error('db down'));

        const result = await service.getNeedById(USER_ID, UserRole.BUSINESS_OWNER, NEED_ID);
        await flush();

        expect(result.id).toBe(NEED_ID);
      });
    });
  });

  // ── getNearbyNeeds ────────────────────────────────────────────────────────

  describe('getNearbyNeeds', () => {
    const nearbyRow = {
      id: NEED_ID,
      categoryId: CATEGORY_ID,
      description: 'Need a plumber',
      price: 15000,
      lat: 51.51,
      lng: -0.13,
      createdAt: CREATED_AT,
      distance: 0.5,
    };

    const businessWithLocation = {
      id: BUSINESS_ID,
      categoryId: CATEGORY_ID,
      location: { lat: 51.5074, lng: -0.1278 },
    };

    it('should throw NotFoundException if business not found', async () => {
      prisma.business.findUnique.mockResolvedValue(null);

      await expect(service.getNearbyNeeds(USER_ID, {})).rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException if business has no location', async () => {
      prisma.business.findUnique.mockResolvedValue({ ...businessWithLocation, location: null });

      await expect(service.getNearbyNeeds(USER_ID, {})).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException if business has no category', async () => {
      prisma.business.findUnique.mockResolvedValue({
        ...businessWithLocation,
        categoryId: null,
      });

      await expect(service.getNearbyNeeds(USER_ID, {})).rejects.toThrow(BadRequestException);
    });

    it('should return nearby needs with distance', async () => {
      prisma.business.findUnique.mockResolvedValue(businessWithLocation);
      prisma.$queryRaw.mockResolvedValue([nearbyRow]);

      const result = await service.getNearbyNeeds(USER_ID, {});

      expect(result.data).toHaveLength(1);
      expect(result.data[0].id).toBe(NEED_ID);
      expect(result.data[0].distance).toBe(0.5);
      expect(result.meta.hasNextPage).toBe(false);
    });

    it('should return empty list when no nearby needs', async () => {
      prisma.business.findUnique.mockResolvedValue(businessWithLocation);
      prisma.$queryRaw.mockResolvedValue([]);

      const result = await service.getNearbyNeeds(USER_ID, {});

      expect(result.data).toHaveLength(0);
      expect(result.meta.hasNextPage).toBe(false);
    });

    it('should set hasNextPage and nextCursor when more items exist', async () => {
      prisma.business.findUnique.mockResolvedValue(businessWithLocation);
      const rows = Array.from({ length: 11 }, (_, i) => ({
        ...nearbyRow,
        id: `n${i}`,
        createdAt: new Date(Date.now() - i * 1000),
      }));
      prisma.$queryRaw.mockResolvedValue(rows);

      const result = await service.getNearbyNeeds(USER_ID, { limit: 10 });

      expect(result.data).toHaveLength(10);
      expect(result.meta.hasNextPage).toBe(true);
      expect(result.meta.nextCursor).not.toBeNull();
    });

    it('should cast bigint price to number', async () => {
      prisma.business.findUnique.mockResolvedValue(businessWithLocation);
      prisma.$queryRaw.mockResolvedValue([{ ...nearbyRow, price: BigInt(15000) }]);

      const result = await service.getNearbyNeeds(USER_ID, {});

      expect(typeof result.data[0].price).toBe('number');
      expect(result.data[0].price).toBe(15000);
    });

    it("should keep the caller's own needs out of the feed", async () => {
      prisma.business.findUnique.mockResolvedValue(businessWithLocation);
      prisma.$queryRaw.mockResolvedValue([]);

      await service.getNearbyNeeds(USER_ID, {});

      // Tagged template: [0] is the SQL fragments, the rest are the bound values.
      const [fragments, ...values] = prisma.$queryRaw.mock.calls[0] as [string[], ...unknown[]];
      expect(fragments.join('?')).toContain('n."userId" <>');
      expect(values).toContain(USER_ID);
    });

    it('should return null price when price is null', async () => {
      prisma.business.findUnique.mockResolvedValue(businessWithLocation);
      prisma.$queryRaw.mockResolvedValue([{ ...nearbyRow, price: null }]);

      const result = await service.getNearbyNeeds(USER_ID, {});

      expect(result.data[0].price).toBeNull();
    });

    it('should also list needs matched to this business through a related service', async () => {
      prisma.business.findUnique.mockResolvedValue(businessWithLocation);
      prisma.$queryRaw.mockResolvedValue([]);

      await service.getNearbyNeeds(USER_ID, {});

      const [fragments, ...values] = prisma.$queryRaw.mock.calls[0] as [string[], ...unknown[]];
      const text = fragments
        .reduce((acc, part, i) => acc + sqlText(values[i - 1]) + part)
        .replace(/\s+/g, ' ');
      // Any of the business's categories, and a section-level need reaches its subcategories --
      // not `Business.categoryId` alone.
      expect(text).toContain('FROM business_categories bc');
      expect(text).toContain('c.id = n."categoryId" OR c."parentId" = n."categoryId"');
      expect(text).toMatch(/\) OR EXISTS \( SELECT 1 FROM need_business_matches m/);
      expect(text).not.toContain('n."categoryId" = ?');
    });

    it("should give every need its own category, not the business's", async () => {
      const otherCategory = { ...makeCategoryRow(), id: 'cat-other', title: 'Drywall' };
      prisma.business.findUnique.mockResolvedValue(businessWithLocation);
      prisma.$queryRaw.mockResolvedValue([
        nearbyRow,
        { ...nearbyRow, id: 'n-related', categoryId: 'cat-other' },
      ]);
      prisma.category.findMany.mockResolvedValue([makeCategoryRow(), otherCategory]);

      const result = await service.getNearbyNeeds(USER_ID, {});

      expect(prisma.category.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: { in: [CATEGORY_ID, 'cat-other'] } } }),
      );
      expect(result.data.map((need) => need.category.id)).toEqual([CATEGORY_ID, 'cat-other']);
    });
  });

  // ── cancelNeed ────────────────────────────────────────────────────────────

  describe('cancelNeed', () => {
    it('should cancel OPEN need and reject ACTIVE offers', async () => {
      const updatedAt = new Date('2026-04-07T11:00:00Z');
      prisma.need.updateMany.mockResolvedValue({ count: 1 });
      prisma.offer.updateMany.mockResolvedValue({ count: 2 });
      prisma.need.findUnique.mockResolvedValue({ updatedAt });

      const result = await service.cancelNeed(USER_ID, NEED_ID);

      expect(result.id).toBe(NEED_ID);
      expect(result.status).toBe(NeedStatus.CANCELLED);
      expect(prisma.offer.updateMany).toHaveBeenCalledWith({
        where: { needId: NEED_ID, status: OfferStatus.ACTIVE },
        data: { status: OfferStatus.REJECTED },
      });
    });

    it('should stamp closedAt with the same moment it records as updatedAt', async () => {
      prisma.need.updateMany.mockResolvedValue({ count: 1 });
      prisma.offer.updateMany.mockResolvedValue({ count: 0 });

      await service.cancelNeed(USER_ID, NEED_ID);

      // One timestamp, not two: the admin activity report bounds the need's reachable window
      // with closedAt, and a drift between the two would make that window disagree with the
      // status change it describes.
      const call = prisma.need.updateMany.mock.calls[0][0] as {
        data: { closedAt: Date; updatedAt: Date };
      };
      expect(call.data.closedAt).toBeInstanceOf(Date);
      expect(call.data.closedAt).toEqual(call.data.updatedAt);
    });

    it('should be idempotent if need is already CANCELLED', async () => {
      const updatedAt = new Date('2026-04-07T11:00:00Z');
      prisma.need.updateMany.mockResolvedValue({ count: 0 });
      prisma.need.findUnique.mockResolvedValue({
        userId: USER_ID,
        status: NeedStatus.CANCELLED,
        updatedAt,
      });

      const result = await service.cancelNeed(USER_ID, NEED_ID);

      expect(result.status).toBe(NeedStatus.CANCELLED);
      expect(prisma.offer.updateMany).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException when need not found', async () => {
      prisma.need.updateMany.mockResolvedValue({ count: 0 });
      prisma.need.findUnique.mockResolvedValue(null);

      await expect(service.cancelNeed(USER_ID, NEED_ID)).rejects.toThrow(NotFoundException);
    });

    it('should throw NotFoundException when need belongs to another user', async () => {
      prisma.need.updateMany.mockResolvedValue({ count: 0 });
      prisma.need.findUnique.mockResolvedValue({
        userId: OTHER_USER_ID,
        status: NeedStatus.OPEN,
        updatedAt: new Date(),
      });

      await expect(service.cancelNeed(USER_ID, NEED_ID)).rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException for COMPLETED need', async () => {
      prisma.need.updateMany.mockResolvedValue({ count: 0 });
      prisma.need.findUnique.mockResolvedValue({
        userId: USER_ID,
        status: NeedStatus.COMPLETED,
        updatedAt: new Date(),
      });

      await expect(service.cancelNeed(USER_ID, NEED_ID)).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException for EXPIRED need', async () => {
      prisma.need.updateMany.mockResolvedValue({ count: 0 });
      prisma.need.findUnique.mockResolvedValue({
        userId: USER_ID,
        status: NeedStatus.EXPIRED,
        updatedAt: new Date(),
      });

      await expect(service.cancelNeed(USER_ID, NEED_ID)).rejects.toThrow(BadRequestException);
    });

    it('should run all operations inside $transaction', async () => {
      prisma.need.updateMany.mockResolvedValue({ count: 1 });
      prisma.offer.updateMany.mockResolvedValue({ count: 0 });
      prisma.need.findUnique.mockResolvedValue({ updatedAt: new Date() });

      await service.cancelNeed(USER_ID, NEED_ID);

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });
  });

  // ── completeNeed ──────────────────────────────────────────────────────────

  describe('completeNeed', () => {
    it('should complete an IN_PROGRESS need', async () => {
      prisma.need.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.completeNeed(USER_ID, NEED_ID);

      expect(result.id).toBe(NEED_ID);
      expect(result.status).toBe(NeedStatus.COMPLETED);
      expect(prisma.need.updateMany).toHaveBeenCalledWith({
        where: { id: NEED_ID, userId: USER_ID, status: NeedStatus.IN_PROGRESS },
        data: {
          status: NeedStatus.COMPLETED,
          closedAt: expect.any(Date),
          updatedAt: expect.any(Date),
        },
      });
    });

    it('should leave offers untouched', async () => {
      prisma.need.updateMany.mockResolvedValue({ count: 1 });

      await service.completeNeed(USER_ID, NEED_ID);

      expect(prisma.offer.updateMany).not.toHaveBeenCalled();
    });

    it('should be idempotent if need is already COMPLETED', async () => {
      const updatedAt = new Date('2026-04-07T11:00:00Z');
      prisma.need.updateMany.mockResolvedValue({ count: 0 });
      prisma.need.findUnique.mockResolvedValue({
        userId: USER_ID,
        status: NeedStatus.COMPLETED,
        updatedAt,
      });

      const result = await service.completeNeed(USER_ID, NEED_ID);

      expect(result.status).toBe(NeedStatus.COMPLETED);
      expect(result.updatedAt).toBe(updatedAt.toISOString());
    });

    it('should throw NotFoundException when need not found', async () => {
      prisma.need.updateMany.mockResolvedValue({ count: 0 });
      prisma.need.findUnique.mockResolvedValue(null);

      await expect(service.completeNeed(USER_ID, NEED_ID)).rejects.toThrow(NotFoundException);
    });

    it('should throw NotFoundException when need belongs to another user', async () => {
      prisma.need.updateMany.mockResolvedValue({ count: 0 });
      prisma.need.findUnique.mockResolvedValue({
        userId: OTHER_USER_ID,
        status: NeedStatus.IN_PROGRESS,
        updatedAt: new Date(),
      });

      await expect(service.completeNeed(USER_ID, NEED_ID)).rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException with the current status for an OPEN need', async () => {
      prisma.need.updateMany.mockResolvedValue({ count: 0 });
      prisma.need.findUnique.mockResolvedValue({
        userId: USER_ID,
        status: NeedStatus.OPEN,
        updatedAt: new Date(),
      });

      await expect(service.completeNeed(USER_ID, NEED_ID)).rejects.toThrow(
        'Need cannot be completed: status is OPEN',
      );
    });

    describe('review request push', () => {
      const withAcceptedOffer = {
        selectedOffer: { businessId: BUSINESS_ID, business: { name: 'Acme Plumbing' } },
      };

      it('should send NEED_REVIEW_REQUEST naming the accepted business and stamp the prompt', async () => {
        prisma.need.updateMany
          .mockResolvedValueOnce({ count: 1 }) // completion
          .mockResolvedValueOnce({ count: 1 }); // prompt claim
        prisma.need.findUnique.mockResolvedValue(withAcceptedOffer);

        await service.completeNeed(USER_ID, NEED_ID);

        expect(prisma.need.updateMany).toHaveBeenLastCalledWith({
          where: { id: NEED_ID, reviewPromptLastSentAt: null },
          data: { reviewPromptCount: { increment: 1 }, reviewPromptLastSentAt: expect.any(Date) },
        });
        expect(notificationsService.sendToUser).toHaveBeenCalledWith({
          userId: USER_ID,
          type: NotificationType.NEED_REVIEW_REQUEST,
          body: expect.stringContaining('Acme Plumbing'),
          data: { needId: NEED_ID, businessId: BUSINESS_ID },
        });
      });

      it('should not send when the need has no accepted offer', async () => {
        prisma.need.updateMany.mockResolvedValue({ count: 1 });
        prisma.need.findUnique.mockResolvedValue({ selectedOffer: null });

        await service.completeNeed(USER_ID, NEED_ID);

        expect(prisma.need.updateMany).toHaveBeenCalledTimes(1);
        expect(notificationsService.sendToUser).not.toHaveBeenCalled();
      });

      it('should not send when the reminder cron already claimed the prompt', async () => {
        prisma.need.updateMany
          .mockResolvedValueOnce({ count: 1 })
          .mockResolvedValueOnce({ count: 0 });
        prisma.need.findUnique.mockResolvedValue(withAcceptedOffer);

        await service.completeNeed(USER_ID, NEED_ID);

        expect(notificationsService.sendToUser).not.toHaveBeenCalled();
      });

      it('should still complete the need when sending fails', async () => {
        prisma.need.updateMany
          .mockResolvedValueOnce({ count: 1 })
          .mockResolvedValueOnce({ count: 1 });
        prisma.need.findUnique.mockResolvedValue(withAcceptedOffer);
        notificationsService.sendToUser.mockRejectedValue(new Error('queue down'));
        jest.spyOn(service['logger'], 'warn').mockImplementation();

        const result = await service.completeNeed(USER_ID, NEED_ID);

        expect(result.status).toBe(NeedStatus.COMPLETED);
      });

      it('should not resend on an idempotent repeat', async () => {
        prisma.need.updateMany.mockResolvedValue({ count: 0 });
        prisma.need.findUnique.mockResolvedValue({
          userId: USER_ID,
          status: NeedStatus.COMPLETED,
          updatedAt: new Date(),
        });

        await service.completeNeed(USER_ID, NEED_ID);

        expect(notificationsService.sendToUser).not.toHaveBeenCalled();
      });
    });
  });

  // ── review fields ─────────────────────────────────────────────────────────

  describe('review fields', () => {
    it('should expose the accepted business and allow a review of a completed need', async () => {
      prisma.need.findUnique.mockResolvedValue(makeReviewableNeedRow());

      const result = await service.getNeedById(USER_ID, UserRole.END_USER, NEED_ID);

      expect(result.acceptedBusiness).toEqual({
        id: BUSINESS_ID,
        name: 'Quick Fix Plumbing',
        logoUrl: 'https://cdn.test/logo.png',
      });
      expect(result.hasReview).toBe(false);
      expect(result.canReview).toBe(true);
    });

    it('should return a null logoUrl for a business without a logo', async () => {
      prisma.need.findUnique.mockResolvedValue(
        makeReviewableNeedRow({
          selectedOffer: { businessId: BUSINESS_ID, business: { name: 'No Logo', logo: null } },
        }),
      );

      const result = await service.getNeedById(USER_ID, UserRole.END_USER, NEED_ID);

      expect(result.acceptedBusiness?.logoUrl).toBeNull();
    });

    it('should not allow a second review once one exists', async () => {
      prisma.need.findUnique.mockResolvedValue(makeReviewableNeedRow({ review: { id: 'rev-1' } }));

      const result = await service.getNeedById(USER_ID, UserRole.END_USER, NEED_ID);

      expect(result.hasReview).toBe(true);
      expect(result.canReview).toBe(false);
    });

    it('should not allow a review of a need that is not completed', async () => {
      prisma.need.findUnique.mockResolvedValue(
        makeReviewableNeedRow({ status: NeedStatus.IN_PROGRESS }),
      );

      const result = await service.getNeedById(USER_ID, UserRole.END_USER, NEED_ID);

      expect(result.acceptedBusiness).not.toBeNull();
      expect(result.canReview).toBe(false);
    });

    it('should not allow a review of a completed need without an accepted offer', async () => {
      prisma.need.findUnique.mockResolvedValue(
        makeReviewableNeedRow({ selectedOfferId: null, selectedOffer: null }),
      );

      const result = await service.getNeedById(USER_ID, UserRole.END_USER, NEED_ID);

      expect(result.acceptedBusiness).toBeNull();
      expect(result.canReview).toBe(false);
    });

    it('should never let a business looking at the need review it', async () => {
      // The business once offered on it, so the completed need stays readable for it.
      prisma.need.findUnique.mockResolvedValue(makeReviewableNeedRow());
      prisma.business.findUnique.mockResolvedValue(makeBusinessRow());
      prisma.$queryRaw.mockResolvedValue([
        makeAvailabilityRow({ status: NeedStatus.COMPLETED, hasOffer: true }),
      ]);
      prisma.offer.findFirst.mockResolvedValue(null);
      prisma.needView.upsert.mockResolvedValue({});

      const result = await service.getNeedById(USER_ID, UserRole.BUSINESS_OWNER, NEED_ID);

      expect(result.canReview).toBe(false);
    });

    it('should carry the review fields in the needs list', async () => {
      prisma.need.findMany.mockResolvedValue([makeReviewableNeedRow()]);

      const result = await service.getMyNeeds(USER_ID, {});

      expect(result.data[0].canReview).toBe(true);
      expect(result.data[0].acceptedBusiness?.id).toBe(BUSINESS_ID);
    });
  });

  // ── getPendingReviewNeed ──────────────────────────────────────────────────

  describe('getPendingReviewNeed', () => {
    it('should look up the earliest completed, accepted, unreviewed, undismissed need', async () => {
      prisma.need.findFirst.mockResolvedValue(makeReviewableNeedRow());

      const result = await service.getPendingReviewNeed(USER_ID);

      expect(result?.id).toBe(NEED_ID);
      expect(result?.canReview).toBe(true);
      expect(prisma.need.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            userId: USER_ID,
            status: NeedStatus.COMPLETED,
            selectedOfferId: { not: null },
            review: { is: null },
            reviewDismissedAt: null,
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        }),
      );
    });

    it('should return null when nothing awaits a review', async () => {
      prisma.need.findFirst.mockResolvedValue(null);

      await expect(service.getPendingReviewNeed(USER_ID)).resolves.toBeNull();
    });
  });

  // ── dismissReviewPrompt ───────────────────────────────────────────────────

  describe('dismissReviewPrompt', () => {
    it('should stamp reviewDismissedAt on a completed need', async () => {
      const dismissedAt = new Date('2026-09-18T12:00:00.000Z');
      prisma.need.findUnique.mockResolvedValue({
        userId: USER_ID,
        status: NeedStatus.COMPLETED,
        reviewDismissedAt: null,
      });
      prisma.need.update.mockResolvedValue({ reviewDismissedAt: dismissedAt });

      const result = await service.dismissReviewPrompt(USER_ID, NEED_ID);

      expect(result).toEqual({ id: NEED_ID, reviewDismissedAt: dismissedAt.toISOString() });
      expect(prisma.need.update).toHaveBeenCalledWith({
        where: { id: NEED_ID },
        data: { reviewDismissedAt: expect.any(Date) },
        select: { reviewDismissedAt: true },
      });
    });

    it('should keep the first dismissal on a repeated call', async () => {
      const firstDismissal = new Date('2026-09-17T08:00:00.000Z');
      prisma.need.findUnique.mockResolvedValue({
        userId: USER_ID,
        status: NeedStatus.COMPLETED,
        reviewDismissedAt: firstDismissal,
      });

      const result = await service.dismissReviewPrompt(USER_ID, NEED_ID);

      expect(result.reviewDismissedAt).toBe(firstDismissal.toISOString());
      expect(prisma.need.update).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException when need not found', async () => {
      prisma.need.findUnique.mockResolvedValue(null);

      await expect(service.dismissReviewPrompt(USER_ID, NEED_ID)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should throw NotFoundException when need belongs to another user', async () => {
      prisma.need.findUnique.mockResolvedValue({
        userId: OTHER_USER_ID,
        status: NeedStatus.COMPLETED,
        reviewDismissedAt: null,
      });

      await expect(service.dismissReviewPrompt(USER_ID, NEED_ID)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should throw BadRequestException for a need that is not completed', async () => {
      prisma.need.findUnique.mockResolvedValue({
        userId: USER_ID,
        status: NeedStatus.IN_PROGRESS,
        reviewDismissedAt: null,
      });

      await expect(service.dismissReviewPrompt(USER_ID, NEED_ID)).rejects.toThrow(
        'Review prompt cannot be dismissed: status is IN_PROGRESS',
      );
      expect(prisma.need.update).not.toHaveBeenCalled();
    });
  });
});
