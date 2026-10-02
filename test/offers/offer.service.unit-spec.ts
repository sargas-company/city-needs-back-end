import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { NeedStatus, NotificationType, OfferStatus, Prisma, UserRole } from '@prisma/client';

import { LaunchProgramService } from '../../src/modules/launch-program/launch-program.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { OfferService } from '../../src/modules/offers/offer.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { paramsOf, sqlOf } from '../utils/raw-sql';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const makePrismaError = (code: string) =>
  Object.assign(new Prisma.PrismaClientKnownRequestError('error', { code, clientVersion: '0' }), {
    code,
  });

const OFFER_ID = 'offer-uuid-1';
const OTHER_OFFER_ID = 'offer-uuid-2';
const NEED_ID = 'need-uuid-1';
const USER_ID = 'user-uuid-1';
const OTHER_USER_ID = 'user-uuid-2';
const BUSINESS_ID = 'biz-uuid-1';
const OTHER_BUSINESS_ID = 'biz-uuid-2';
const CATEGORY_ID = 'cat-uuid-1';
const CREATED_AT = new Date('2026-04-07T10:00:00.000Z');
const UPDATED_AT = new Date('2026-04-07T10:00:00.000Z');

const makeOfferRow = (overrides = {}) => ({
  id: OFFER_ID,
  needId: NEED_ID,
  businessId: BUSINESS_ID,
  price: 15000,
  message: 'I can come this weekend',
  details: null,
  status: OfferStatus.ACTIVE,
  createdAt: CREATED_AT,
  updatedAt: UPDATED_AT,
  ...overrides,
});

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describe('OfferService', () => {
  let service: OfferService;
  let prisma: {
    $transaction: jest.Mock;
    $queryRaw: jest.Mock;
    business: { findUnique: jest.Mock; findUniqueOrThrow: jest.Mock; update: jest.Mock };
    need: { findUnique: jest.Mock; update: jest.Mock; updateMany: jest.Mock };
    offer: {
      create: jest.Mock;
      findUnique: jest.Mock;
      findMany: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
      count: jest.Mock;
    };
  };
  let notificationsService: { sendToUser: jest.Mock };
  let launchProgramService: { getSettings: jest.Mock; lockBusiness: jest.Mock };

  const setupTransaction = () => {
    prisma.$transaction.mockImplementation((cb: (tx: typeof prisma) => Promise<unknown>) =>
      cb(prisma),
    );
  };

  beforeEach(async () => {
    prisma = {
      $transaction: jest.fn(),
      $queryRaw: jest.fn(),
      business: { findUnique: jest.fn(), findUniqueOrThrow: jest.fn(), update: jest.fn() },
      need: { findUnique: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
      offer: {
        create: jest.fn(),
        findUnique: jest.fn(),
        findMany: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        count: jest.fn().mockResolvedValue(0),
      },
    };

    notificationsService = { sendToUser: jest.fn().mockResolvedValue(undefined) };
    launchProgramService = {
      getSettings: jest.fn().mockResolvedValue(null),
      lockBusiness: jest.fn().mockResolvedValue(false),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OfferService,
        { provide: PrismaService, useValue: prisma },
        { provide: NotificationsService, useValue: notificationsService },
        { provide: LaunchProgramService, useValue: launchProgramService },
      ],
    }).compile();

    service = module.get<OfferService>(OfferService);
    setupTransaction();
  });

  // ── createOffer ───────────────────────────────────────────────────────────

  describe('createOffer', () => {
    const dto = { needId: NEED_ID, price: 15000, message: 'I can help' };

    // The need belongs to somebody else: answering your own need is rejected outright,
    // so `USER_ID` here would make every case below fail for the wrong reason.
    const needLock = { id: NEED_ID, userId: OTHER_USER_ID, status: NeedStatus.OPEN };

    /** What `resolveNeedAvailability` reads for the need; available unless a case says otherwise. */
    const availabilityRow = (overrides: Record<string, unknown> = {}) => ({
      id: NEED_ID,
      status: NeedStatus.OPEN,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      withinServiceArea: true,
      offersService: true,
      hasOffer: false,
      wasNotified: false,
      wasViewed: false,
      ...overrides,
    });

    beforeEach(() => {
      prisma.business.findUniqueOrThrow.mockResolvedValue({
        id: BUSINESS_ID,
        categoryId: 'cat-1',
        serviceAreaType: 'RADIUS',
        serviceRadiusKm: 20,
        location: { lat: 51.5, lng: -0.12 },
      });
      // The first raw query locks the need (each case queues it); every later one is the
      // availability read.
      prisma.$queryRaw.mockResolvedValue([availabilityRow()]);
    });

    const expectUnavailable = async (reason: string) => {
      const error = await service.createOffer(USER_ID, dto).then(
        () => {
          throw new Error('expected the offer to be refused');
        },
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(ForbiddenException);
      expect((error as ForbiddenException).getResponse()).toEqual(
        expect.objectContaining({ errorCode: 'NEED_UNAVAILABLE', reason }),
      );
      expect(prisma.offer.create).not.toHaveBeenCalled();
      expect(notificationsService.sendToUser).not.toHaveBeenCalled();
    };

    it('should refuse an offer on a need outside the service area', async () => {
      prisma.business.findUnique.mockResolvedValue({ id: BUSINESS_ID });
      prisma.$queryRaw
        .mockResolvedValueOnce([needLock])
        .mockResolvedValueOnce([availabilityRow({ withinServiceArea: false })]);

      await expectUnavailable('OUT_OF_SERVICE_AREA');
    });

    it('should refuse an offer on a need the business no longer offers a service for', async () => {
      prisma.business.findUnique.mockResolvedValue({ id: BUSINESS_ID });
      prisma.$queryRaw
        .mockResolvedValueOnce([needLock])
        .mockResolvedValueOnce([availabilityRow({ offersService: false })]);

      await expectUnavailable('SERVICE_MISMATCH');
    });

    it('should refuse an offer on a need past its expiry the cron has not swept yet', async () => {
      prisma.business.findUnique.mockResolvedValue({ id: BUSINESS_ID });
      prisma.$queryRaw
        .mockResolvedValueOnce([needLock])
        .mockResolvedValueOnce([availabilityRow({ expiresAt: new Date(Date.now() - 1000) })]);

      await expectUnavailable('EXPIRED');
    });

    it('should let a business that already offered on the need offer again', async () => {
      prisma.business.findUnique.mockResolvedValue({ id: BUSINESS_ID });
      prisma.$queryRaw
        .mockResolvedValueOnce([needLock])
        .mockResolvedValueOnce([
          availabilityRow({ withinServiceArea: false, offersService: false, hasOffer: true }),
        ]);
      prisma.offer.create.mockResolvedValue(makeOfferRow());

      await expect(service.createOffer(USER_ID, dto)).resolves.toEqual(
        expect.objectContaining({ id: OFFER_ID }),
      );
    });

    it("should check availability against the offering business's own area and category", async () => {
      prisma.business.findUnique.mockResolvedValue({ id: BUSINESS_ID });
      prisma.$queryRaw.mockResolvedValueOnce([needLock]);
      prisma.offer.create.mockResolvedValue(makeOfferRow());

      await service.createOffer(USER_ID, dto);

      expect(prisma.business.findUniqueOrThrow).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: BUSINESS_ID } }),
      );
      const [, ...values] = prisma.$queryRaw.mock.calls[1] as [string[], ...unknown[]];
      expect(values).toEqual(expect.arrayContaining([BUSINESS_ID]));
      // The category half reads the business's categories, not a copied `categoryId`.
      const categoryMatch = values.find(
        (v) =>
          typeof v === 'object' &&
          v !== null &&
          'strings' in v &&
          (v as { strings: string[] }).strings.join('?').includes('FROM business_categories bc'),
      ) as { values: unknown[] } | undefined;
      expect(categoryMatch?.values).toEqual([BUSINESS_ID]);
    });

    it('should create offer for an OPEN need', async () => {
      prisma.business.findUnique.mockResolvedValue({ id: BUSINESS_ID });
      prisma.$queryRaw.mockResolvedValueOnce([needLock]);
      prisma.offer.create.mockResolvedValue(makeOfferRow());

      const result = await service.createOffer(USER_ID, dto);

      expect(result.id).toBe(OFFER_ID);
      expect(result.status).toBe(OfferStatus.ACTIVE);
    });

    it('should throw NotFoundException if business not found', async () => {
      prisma.business.findUnique.mockResolvedValue(null);

      await expect(service.createOffer(USER_ID, dto)).rejects.toThrow(NotFoundException);
    });

    it('should throw NotFoundException if need not found', async () => {
      prisma.business.findUnique.mockResolvedValue({ id: BUSINESS_ID });
      prisma.$queryRaw.mockResolvedValueOnce([]);

      await expect(service.createOffer(USER_ID, dto)).rejects.toThrow(NotFoundException);
    });

    it('should throw ForbiddenException when responding to your own need', async () => {
      prisma.business.findUnique.mockResolvedValue({ id: BUSINESS_ID });
      prisma.$queryRaw.mockResolvedValueOnce([{ ...needLock, userId: USER_ID }]);

      await expect(service.createOffer(USER_ID, dto)).rejects.toThrow(ForbiddenException);
      expect(prisma.offer.create).not.toHaveBeenCalled();
    });

    it('should throw BadRequestException if need is IN_PROGRESS', async () => {
      prisma.business.findUnique.mockResolvedValue({ id: BUSINESS_ID });
      prisma.$queryRaw.mockResolvedValueOnce([{ ...needLock, status: NeedStatus.IN_PROGRESS }]);

      await expect(service.createOffer(USER_ID, dto)).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException if need is CANCELLED', async () => {
      prisma.business.findUnique.mockResolvedValue({ id: BUSINESS_ID });
      prisma.$queryRaw.mockResolvedValueOnce([{ ...needLock, status: NeedStatus.CANCELLED }]);

      await expect(service.createOffer(USER_ID, dto)).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException if need is EXPIRED', async () => {
      prisma.business.findUnique.mockResolvedValue({ id: BUSINESS_ID });
      prisma.$queryRaw.mockResolvedValueOnce([{ ...needLock, status: NeedStatus.EXPIRED }]);

      await expect(service.createOffer(USER_ID, dto)).rejects.toThrow(BadRequestException);
    });

    it('should throw ConflictException for duplicate offer (P2002)', async () => {
      prisma.business.findUnique.mockResolvedValue({ id: BUSINESS_ID });
      prisma.$queryRaw.mockResolvedValueOnce([needLock]);
      prisma.offer.create.mockRejectedValue(makePrismaError('P2002'));

      await expect(service.createOffer(USER_ID, dto)).rejects.toThrow(ConflictException);
    });

    it('should throw BadRequestException for invalid needId (P2003)', async () => {
      prisma.business.findUnique.mockResolvedValue({ id: BUSINESS_ID });
      prisma.$queryRaw.mockResolvedValueOnce([needLock]);
      prisma.offer.create.mockRejectedValue(makePrismaError('P2003'));

      await expect(service.createOffer(USER_ID, dto)).rejects.toThrow(BadRequestException);
    });

    it('should rethrow unknown DB errors', async () => {
      prisma.business.findUnique.mockResolvedValue({ id: BUSINESS_ID });
      prisma.$queryRaw.mockResolvedValueOnce([needLock]);
      prisma.offer.create.mockRejectedValue(new Error('db crash'));

      await expect(service.createOffer(USER_ID, dto)).rejects.toThrow('db crash');
    });

    it('should trim whitespace from message', async () => {
      prisma.business.findUnique.mockResolvedValue({ id: BUSINESS_ID });
      prisma.$queryRaw.mockResolvedValueOnce([needLock]);
      prisma.offer.create.mockResolvedValue(makeOfferRow());

      await service.createOffer(USER_ID, { ...dto, message: '  hello  ' });

      expect(prisma.offer.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ message: 'hello' }),
        }),
      );
    });

    it('should store null when message is empty after trim', async () => {
      prisma.business.findUnique.mockResolvedValue({ id: BUSINESS_ID });
      prisma.$queryRaw.mockResolvedValueOnce([needLock]);
      prisma.offer.create.mockResolvedValue(makeOfferRow());

      await service.createOffer(USER_ID, { ...dto, message: '   ' });

      expect(prisma.offer.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ message: null }),
        }),
      );
    });

    it('should trim details and store null when they are absent or blank', async () => {
      prisma.business.findUnique.mockResolvedValue({ id: BUSINESS_ID });
      prisma.offer.create.mockResolvedValue(makeOfferRow());

      for (const details of ['  Parts included  ', '   ', undefined]) {
        prisma.$queryRaw.mockResolvedValueOnce([needLock]);
        await service.createOffer(USER_ID, { ...dto, details });
      }

      const stored = prisma.offer.create.mock.calls.map(
        ([args]: [{ data: { details: string | null } }]) => args.data.details,
      );
      expect(stored).toEqual(['Parts included', null, null]);
    });

    it('should return details in the response', async () => {
      prisma.business.findUnique.mockResolvedValue({ id: BUSINESS_ID });
      prisma.$queryRaw.mockResolvedValueOnce([needLock]);
      prisma.offer.create.mockResolvedValue(makeOfferRow({ details: 'Parts included' }));

      const result = await service.createOffer(USER_ID, { ...dto, details: 'Parts included' });

      expect(result.details).toBe('Parts included');
    });

    it('should send OFFER_CREATED notification to need owner', async () => {
      prisma.business.findUnique.mockResolvedValue({ id: BUSINESS_ID });
      prisma.$queryRaw.mockResolvedValueOnce([needLock]);
      prisma.offer.create.mockResolvedValue(makeOfferRow());

      await service.createOffer(USER_ID, dto);

      expect(notificationsService.sendToUser).toHaveBeenCalledWith({
        userId: OTHER_USER_ID,
        type: NotificationType.OFFER_CREATED,
        data: { offerId: OFFER_ID, needId: NEED_ID },
      });
    });

    it('should return offer even if notification throws', async () => {
      prisma.business.findUnique.mockResolvedValue({ id: BUSINESS_ID });
      prisma.$queryRaw.mockResolvedValueOnce([needLock]);
      prisma.offer.create.mockResolvedValue(makeOfferRow());
      notificationsService.sendToUser.mockRejectedValue(new Error('push failed'));

      const result = await service.createOffer(USER_ID, dto);
      expect(result.id).toBe(OFFER_ID);
    });

    it('should move the need to BUSINESS_RESPONDED, guarded by its current status', async () => {
      prisma.business.findUnique.mockResolvedValue({ id: BUSINESS_ID });
      prisma.$queryRaw.mockResolvedValueOnce([{ ...needLock, status: NeedStatus.MATCHED }]);
      prisma.offer.create.mockResolvedValue(makeOfferRow());

      await service.createOffer(USER_ID, dto);

      // The guard is what keeps a second offer from rolling the status back.
      expect(prisma.need.updateMany).toHaveBeenCalledWith({
        where: {
          id: NEED_ID,
          status: { in: [NeedStatus.OPEN, NeedStatus.MATCHED] },
        },
        data: { status: NeedStatus.BUSINESS_RESPONDED },
      });
    });

    it('should accept an offer on a need that is already BUSINESS_RESPONDED', async () => {
      prisma.business.findUnique.mockResolvedValue({ id: BUSINESS_ID });
      prisma.$queryRaw.mockResolvedValueOnce([
        { ...needLock, status: NeedStatus.BUSINESS_RESPONDED },
      ]);
      prisma.offer.create.mockResolvedValue(makeOfferRow());
      prisma.need.updateMany.mockResolvedValue({ count: 0 });

      const result = await service.createOffer(USER_ID, dto);

      expect(result.id).toBe(OFFER_ID);
    });
  });

  // ── getOffersForNeed ──────────────────────────────────────────────────────

  describe('getOffersForNeed', () => {
    const NEED = { userId: USER_ID, lat: 51.5074, lng: -0.1278 };

    /** One row as Postgres returns it for the offers-for-need query. */
    const makeForNeedRow = (overrides: Record<string, unknown> = {}) => ({
      id: OFFER_ID,
      price: 15000,
      message: 'I can help',
      details: null,
      status: OfferStatus.ACTIVE,
      createdAt: CREATED_AT,
      isPremium: false,
      distanceKm: 8.4,
      distanceBucket: 0,
      businessId: BUSINESS_ID,
      businessName: 'Best Plumbing',
      ratingAvg: 4.5,
      ratingCount: 10,
      logoId: null,
      logoUrl: null,
      ...overrides,
    });

    it('should throw NotFoundException if need not found', async () => {
      prisma.need.findUnique.mockResolvedValue(null);

      await expect(service.getOffersForNeed(USER_ID, NEED_ID, {})).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should throw ForbiddenException if user does not own the need', async () => {
      prisma.need.findUnique.mockResolvedValue({ ...NEED, userId: OTHER_USER_ID });

      await expect(service.getOffersForNeed(USER_ID, NEED_ID, {})).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('should return paginated offers with business info and distance', async () => {
      prisma.need.findUnique.mockResolvedValue(NEED);
      prisma.$queryRaw.mockResolvedValue([makeForNeedRow()]);

      const result = await service.getOffersForNeed(USER_ID, NEED_ID, {});

      expect(result.data).toHaveLength(1);
      expect(result.data[0].business.name).toBe('Best Plumbing');
      expect(result.data[0].distanceKm).toBe(8.4);
      expect(result.meta.hasNextPage).toBe(false);
    });

    it('should report the total count across pages, filtered like the list', async () => {
      prisma.need.findUnique.mockResolvedValue(NEED);
      prisma.$queryRaw.mockResolvedValue(
        Array.from({ length: 3 }, (_, i) => makeForNeedRow({ id: `offer-${i}` })),
      );
      prisma.offer.count.mockResolvedValue(7);

      const result = await service.getOffersForNeed(USER_ID, NEED_ID, {
        limit: 2,
        status: OfferStatus.ACTIVE,
      });

      expect(result.meta.totalCount).toBe(7);
      expect(prisma.offer.count).toHaveBeenCalledWith({
        where: { needId: NEED_ID, status: OfferStatus.ACTIVE },
      });
    });

    it('should count every offer on the need when no status is given', async () => {
      prisma.need.findUnique.mockResolvedValue(NEED);
      prisma.$queryRaw.mockResolvedValue([]);

      await service.getOffersForNeed(USER_ID, NEED_ID, {});

      expect(prisma.offer.count).toHaveBeenCalledWith({ where: { needId: NEED_ID } });
    });

    it('should return a null distance for a business without a location', async () => {
      prisma.need.findUnique.mockResolvedValue(NEED);
      prisma.$queryRaw.mockResolvedValue([makeForNeedRow({ distanceKm: null, distanceBucket: 3 })]);

      const result = await service.getOffersForNeed(USER_ID, NEED_ID, {});

      expect(result.data[0].distanceKm).toBeNull();
    });

    it('should set hasNextPage when more items exist', async () => {
      prisma.need.findUnique.mockResolvedValue(NEED);
      prisma.$queryRaw.mockResolvedValue(
        Array.from({ length: 11 }, (_, i) => makeForNeedRow({ id: `offer-${i}` })),
      );

      const result = await service.getOffersForNeed(USER_ID, NEED_ID, { limit: 10 });

      expect(result.data).toHaveLength(10);
      expect(result.meta.hasNextPage).toBe(true);
    });

    // ── ranking ─────────────────────────────────────────────────────────────

    it('should rank by premium, then distance bucket, then price', async () => {
      prisma.need.findUnique.mockResolvedValue(NEED);
      prisma.$queryRaw.mockResolvedValue([]);

      await service.getOffersForNeed(USER_ID, NEED_ID, {});

      const sql = sqlOf(prisma.$queryRaw);
      // The business point comes from its location, joined in without dropping
      // businesses that have none.
      expect(sql).toContain('LEFT JOIN locations bl ON bl."businessId" = b.id');
      expect(sql).toContain('acos');
      expect(sql.replace(/\s+/g, ' ')).toMatch(
        /ORDER BY .*DESC, \(CASE WHEN.*END\) ASC, o.price ASC, o.id DESC/,
      );
      // Bucket edges are bound as parameters, the bucket numbers are literals.
      expect(paramsOf(prisma.$queryRaw)).toEqual(expect.arrayContaining([10, 50, 200]));
      expect(sql).toContain('ELSE 3 END');
    });

    it('should encode the distance bucket into the next cursor', async () => {
      prisma.need.findUnique.mockResolvedValue(NEED);
      prisma.$queryRaw.mockResolvedValue(
        Array.from({ length: 2 }, (_, i) =>
          makeForNeedRow({ id: `offer-${i}`, distanceBucket: 2, isPremium: true }),
        ),
      );

      const result = await service.getOffersForNeed(USER_ID, NEED_ID, { limit: 1 });

      expect(result.meta.nextCursor).not.toBeNull();
      expect(
        JSON.parse(Buffer.from(result.meta.nextCursor as string, 'base64').toString('utf-8')),
      ).toEqual({ isPremium: 1, distanceBucket: 2, price: 15000, id: 'offer-0' });
    });

    it('should page on the full sort key, bucket included', async () => {
      prisma.need.findUnique.mockResolvedValue(NEED);
      prisma.$queryRaw.mockResolvedValue([]);

      const cursor = Buffer.from(
        JSON.stringify({ isPremium: 1, distanceBucket: 2, price: 15000, id: OFFER_ID }),
      ).toString('base64');

      await service.getOffersForNeed(USER_ID, NEED_ID, { cursor });

      const params = paramsOf(prisma.$queryRaw);
      expect(params).toContain(2);
      expect(params).toContain(15000);
      expect(params).toContain(OFFER_ID);
    });

    it('should reject a cursor from the old three-key shape', async () => {
      prisma.need.findUnique.mockResolvedValue(NEED);

      const stale = Buffer.from(
        JSON.stringify({ isPremium: 1, price: 15000, id: OFFER_ID }),
      ).toString('base64');

      await expect(service.getOffersForNeed(USER_ID, NEED_ID, { cursor: stale })).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  // ── getMyOffers ───────────────────────────────────────────────────────────

  describe('getMyOffers', () => {
    it('should throw NotFoundException if business not found', async () => {
      prisma.business.findUnique.mockResolvedValue(null);

      await expect(service.getMyOffers(USER_ID, {})).rejects.toThrow(NotFoundException);
    });

    it('should return paginated offers with need info', async () => {
      prisma.business.findUnique.mockResolvedValue({ id: BUSINESS_ID });
      prisma.offer.findMany.mockResolvedValue([
        {
          id: OFFER_ID,
          price: 15000,
          message: null,
          status: OfferStatus.ACTIVE,
          createdAt: CREATED_AT,
          need: {
            id: NEED_ID,
            description: 'Need a plumber',
            categoryId: CATEGORY_ID,
            status: NeedStatus.OPEN,
          },
        },
      ]);

      const result = await service.getMyOffers(USER_ID, {});

      expect(result.data).toHaveLength(1);
      expect(result.data[0].need.id).toBe(NEED_ID);
    });
  });

  // ── getOfferById ──────────────────────────────────────────────────────────

  describe('getOfferById', () => {
    it('should throw NotFoundException when offer not found', async () => {
      prisma.offer.findUnique.mockResolvedValue(null);

      await expect(service.getOfferById(USER_ID, UserRole.END_USER, OFFER_ID)).rejects.toThrow(
        NotFoundException,
      );
    });

    describe('END_USER', () => {
      it('should return offer for own need', async () => {
        prisma.offer.findUnique.mockResolvedValue({
          ...makeOfferRow(),
          need: { userId: USER_ID },
        });

        const result = await service.getOfferById(USER_ID, UserRole.END_USER, OFFER_ID);
        expect(result.id).toBe(OFFER_ID);
      });

      it('should throw NotFoundException if offer belongs to another user need', async () => {
        prisma.offer.findUnique.mockResolvedValue({
          ...makeOfferRow(),
          need: { userId: OTHER_USER_ID },
        });

        await expect(service.getOfferById(USER_ID, UserRole.END_USER, OFFER_ID)).rejects.toThrow(
          NotFoundException,
        );
      });
    });

    describe('BUSINESS_OWNER', () => {
      it('should return own business offer', async () => {
        prisma.offer.findUnique.mockResolvedValue({
          ...makeOfferRow(),
          need: { userId: OTHER_USER_ID },
          business: { ownerUserId: USER_ID },
        });

        const result = await service.getOfferById(USER_ID, UserRole.BUSINESS_OWNER, OFFER_ID);
        expect(result.id).toBe(OFFER_ID);
      });

      it('should throw ForbiddenException for another business offer', async () => {
        prisma.offer.findUnique.mockResolvedValue({
          ...makeOfferRow({ businessId: OTHER_BUSINESS_ID }),
          need: { userId: OTHER_USER_ID },
          business: { ownerUserId: OTHER_USER_ID },
        });

        await expect(
          service.getOfferById(USER_ID, UserRole.BUSINESS_OWNER, OFFER_ID),
        ).rejects.toThrow(ForbiddenException);
      });
    });
  });

  // ── rejectOffer ───────────────────────────────────────────────────────────

  describe('rejectOffer', () => {
    it('should reject an ACTIVE offer', async () => {
      const updatedAt = new Date('2026-04-07T11:00:00Z');
      prisma.offer.updateMany.mockResolvedValue({ count: 1 });
      prisma.offer.findUnique.mockResolvedValue({ updatedAt });

      const result = await service.rejectOffer(USER_ID, OFFER_ID);

      expect(result.id).toBe(OFFER_ID);
      expect(result.status).toBe(OfferStatus.REJECTED);
    });

    it('should be idempotent if already REJECTED', async () => {
      const updatedAt = new Date('2026-04-07T11:00:00Z');
      prisma.offer.updateMany.mockResolvedValue({ count: 0 });
      prisma.offer.findUnique.mockResolvedValue({
        status: OfferStatus.REJECTED,
        need: { userId: USER_ID },
        updatedAt,
      });

      const result = await service.rejectOffer(USER_ID, OFFER_ID);
      expect(result.status).toBe(OfferStatus.REJECTED);
    });

    it('should throw NotFoundException if offer not found', async () => {
      prisma.offer.updateMany.mockResolvedValue({ count: 0 });
      prisma.offer.findUnique.mockResolvedValue(null);

      await expect(service.rejectOffer(USER_ID, OFFER_ID)).rejects.toThrow(NotFoundException);
    });

    it('should throw NotFoundException if need belongs to another user', async () => {
      prisma.offer.updateMany.mockResolvedValue({ count: 0 });
      prisma.offer.findUnique.mockResolvedValue({
        status: OfferStatus.ACTIVE,
        need: { userId: OTHER_USER_ID },
        updatedAt: new Date(),
      });

      await expect(service.rejectOffer(USER_ID, OFFER_ID)).rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException for ACCEPTED offer', async () => {
      prisma.offer.updateMany.mockResolvedValue({ count: 0 });
      prisma.offer.findUnique.mockResolvedValue({
        status: OfferStatus.ACCEPTED,
        need: { userId: USER_ID },
        updatedAt: new Date(),
      });

      await expect(service.rejectOffer(USER_ID, OFFER_ID)).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException for CANCELLED offer', async () => {
      prisma.offer.updateMany.mockResolvedValue({ count: 0 });
      prisma.offer.findUnique.mockResolvedValue({
        status: OfferStatus.CANCELLED,
        need: { userId: USER_ID },
        updatedAt: new Date(),
      });

      await expect(service.rejectOffer(USER_ID, OFFER_ID)).rejects.toThrow(BadRequestException);
    });

    it('should run inside $transaction', async () => {
      prisma.offer.updateMany.mockResolvedValue({ count: 1 });
      prisma.offer.findUnique.mockResolvedValue({ updatedAt: new Date() });

      await service.rejectOffer(USER_ID, OFFER_ID);

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });
  });

  // ── cancelOffer ───────────────────────────────────────────────────────────

  describe('cancelOffer', () => {
    it('should cancel an ACTIVE offer', async () => {
      const updatedAt = new Date('2026-04-07T11:00:00Z');
      prisma.business.findUnique.mockResolvedValue({ id: BUSINESS_ID });
      prisma.offer.updateMany.mockResolvedValue({ count: 1 });
      prisma.offer.findUnique.mockResolvedValue({ updatedAt });

      const result = await service.cancelOffer(USER_ID, OFFER_ID);

      expect(result.id).toBe(OFFER_ID);
      expect(result.status).toBe(OfferStatus.CANCELLED);
    });

    it('should be idempotent if already CANCELLED', async () => {
      const updatedAt = new Date();
      prisma.business.findUnique.mockResolvedValue({ id: BUSINESS_ID });
      prisma.offer.updateMany.mockResolvedValue({ count: 0 });
      prisma.offer.findUnique.mockResolvedValue({
        businessId: BUSINESS_ID,
        status: OfferStatus.CANCELLED,
        updatedAt,
      });

      const result = await service.cancelOffer(USER_ID, OFFER_ID);
      expect(result.status).toBe(OfferStatus.CANCELLED);
    });

    it('should throw NotFoundException if offer not found', async () => {
      prisma.business.findUnique.mockResolvedValue({ id: BUSINESS_ID });
      prisma.offer.updateMany.mockResolvedValue({ count: 0 });
      prisma.offer.findUnique.mockResolvedValue(null);

      await expect(service.cancelOffer(USER_ID, OFFER_ID)).rejects.toThrow(NotFoundException);
    });

    it('should throw NotFoundException if business not found', async () => {
      prisma.business.findUnique.mockResolvedValue(null);

      await expect(service.cancelOffer(USER_ID, OFFER_ID)).rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException for ACCEPTED offer', async () => {
      prisma.business.findUnique.mockResolvedValue({ id: BUSINESS_ID });
      prisma.offer.updateMany.mockResolvedValue({ count: 0 });
      prisma.offer.findUnique.mockResolvedValue({
        businessId: BUSINESS_ID,
        status: OfferStatus.ACCEPTED,
        updatedAt: new Date(),
      });

      await expect(service.cancelOffer(USER_ID, OFFER_ID)).rejects.toThrow(BadRequestException);
    });

    it('should run inside $transaction', async () => {
      prisma.business.findUnique.mockResolvedValue({ id: BUSINESS_ID });
      prisma.offer.updateMany.mockResolvedValue({ count: 1 });
      prisma.offer.findUnique.mockResolvedValue({ updatedAt: new Date() });

      await service.cancelOffer(USER_ID, OFFER_ID);

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });
  });

  // ── acceptOffer ───────────────────────────────────────────────────────────

  describe('acceptOffer', () => {
    const offerLock = {
      id: OFFER_ID,
      needId: NEED_ID,
      status: OfferStatus.ACTIVE,
      businessId: BUSINESS_ID,
    };
    const needLock = { id: NEED_ID, userId: USER_ID, status: NeedStatus.OPEN };

    beforeEach(() => {
      prisma.$queryRaw.mockResolvedValueOnce([offerLock]).mockResolvedValueOnce([needLock]);
      prisma.need.update = jest.fn().mockResolvedValue({});
      prisma.offer.updateMany.mockResolvedValue({ count: 1 });
      prisma.offer.update.mockResolvedValue({
        id: OFFER_ID,
        status: OfferStatus.ACCEPTED,
        businessId: BUSINESS_ID,
      });
      prisma.business.update.mockResolvedValue({});
    });

    it('should accept offer, close need and reject other offers', async () => {
      const result = await service.acceptOffer(USER_ID, OFFER_ID);

      expect(result.id).toBe(OFFER_ID);
      expect(result.needStatus).toBe(NeedStatus.IN_PROGRESS);
      expect(prisma.need.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: NeedStatus.IN_PROGRESS,
            selectedOfferId: OFFER_ID,
            // Stamped here so the auto-complete sweep has a clock to measure from.
            inProgressAt: expect.any(Date),
            closedAt: expect.any(Date),
          }),
        }),
      );
      expect(prisma.offer.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            needId: NEED_ID,
            status: OfferStatus.ACTIVE,
            id: { not: OFFER_ID },
          }),
          data: { status: OfferStatus.REJECTED },
        }),
      );
    });

    it('should increment acceptedOffersCount on the business', async () => {
      await service.acceptOffer(USER_ID, OFFER_ID);

      expect(prisma.business.update).toHaveBeenCalledWith({
        where: { id: BUSINESS_ID },
        data: { acceptedOffersCount: { increment: 1 } },
      });
    });

    it('should throw NotFoundException if offer not found', async () => {
      prisma.$queryRaw.mockReset().mockResolvedValueOnce([]);

      await expect(service.acceptOffer(USER_ID, OFFER_ID)).rejects.toThrow(NotFoundException);
    });

    it('should throw NotFoundException if need not found', async () => {
      prisma.$queryRaw.mockReset().mockResolvedValueOnce([offerLock]).mockResolvedValueOnce([]);

      await expect(service.acceptOffer(USER_ID, OFFER_ID)).rejects.toThrow(NotFoundException);
    });

    it('should throw ForbiddenException if need belongs to another user', async () => {
      prisma.$queryRaw
        .mockReset()
        .mockResolvedValueOnce([offerLock])
        .mockResolvedValueOnce([{ ...needLock, userId: OTHER_USER_ID }]);

      await expect(service.acceptOffer(USER_ID, OFFER_ID)).rejects.toThrow(ForbiddenException);
    });

    it('should throw BadRequestException if need is not OPEN', async () => {
      prisma.$queryRaw
        .mockReset()
        .mockResolvedValueOnce([offerLock])
        .mockResolvedValueOnce([{ ...needLock, status: NeedStatus.IN_PROGRESS }]);

      await expect(service.acceptOffer(USER_ID, OFFER_ID)).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException if offer is not ACTIVE', async () => {
      prisma.$queryRaw
        .mockReset()
        .mockResolvedValueOnce([{ ...offerLock, status: OfferStatus.CANCELLED }])
        .mockResolvedValueOnce([needLock]);

      await expect(service.acceptOffer(USER_ID, OFFER_ID)).rejects.toThrow(BadRequestException);
    });

    it('should throw ConflictException on P2002 race condition', async () => {
      prisma.offer.update.mockRejectedValue(makePrismaError('P2002'));

      await expect(service.acceptOffer(USER_ID, OFFER_ID)).rejects.toThrow(ConflictException);
    });

    it('should run all operations inside $transaction', async () => {
      await service.acceptOffer(USER_ID, OFFER_ID);

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });
  });
});
