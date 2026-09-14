import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { NeedStatus, OfferStatus, UserRole } from '@prisma/client';
import request from 'supertest';

import { DbUserAuthGuard } from '../../src/common/guards/db-user-auth.guard';
import { RolesGuard } from '../../src/common/guards/roles.guard';
import { AuthedRequestGate } from '../../src/common/types/request-content.type';
import { OfferController } from '../../src/modules/offers/offer.controller';
import { OfferService } from '../../src/modules/offers/offer.service';

// ---------------------------------------------------------------------------
// Factories
// ---------------------------------------------------------------------------

const makeUser = (overrides = {}) => ({
  id: 'user-uuid-1',
  role: UserRole.BUSINESS_OWNER,
  status: 'ACTIVE',
  ...overrides,
});

const makeOfferResponse = (overrides = {}) => ({
  id: 'offer-uuid-1',
  needId: 'need-uuid-1',
  businessId: 'biz-uuid-1',
  price: 15000,
  message: 'I can come this weekend',
  status: OfferStatus.ACTIVE,
  createdAt: '2026-04-07T10:00:00.000Z',
  updatedAt: '2026-04-07T10:00:00.000Z',
  ...overrides,
});

const NEED_UUID = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890';
const OFFER_UUID = 'b2c3d4e5-f6a7-8901-bcde-f12345678901';

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describe('OfferController (e2e)', () => {
  let app: INestApplication;
  let offerService: {
    createOffer: jest.Mock;
    getMyOffers: jest.Mock;
    getOfferById: jest.Mock;
    cancelOffer: jest.Mock;
    rejectOffer: jest.Mock;
    acceptOffer: jest.Mock;
  };
  let currentUser: ReturnType<typeof makeUser>;
  // `null` reproduces a build that predates X-Account-Mode: no gate on the request at all.
  let currentGate: Partial<AuthedRequestGate> | null;

  beforeEach(async () => {
    offerService = {
      createOffer: jest.fn(),
      getMyOffers: jest.fn(),
      getOfferById: jest.fn(),
      cancelOffer: jest.fn(),
      rejectOffer: jest.fn(),
      acceptOffer: jest.fn(),
    };
    currentUser = makeUser();
    currentGate = null;

    const module: TestingModule = await Test.createTestingModule({
      controllers: [OfferController],
      providers: [{ provide: OfferService, useValue: offerService }],
    })
      .overrideGuard(DbUserAuthGuard)
      .useValue({
        canActivate: (ctx: any) => {
          const req = ctx.switchToHttp().getRequest();
          req.user = currentUser;
          if (currentGate) req.gate = currentGate;
          return true;
        },
      })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  // ── POST /offers ──────────────────────────────────────────────────────────

  describe('POST /offers', () => {
    const validBody = {
      needId: NEED_UUID,
      price: 15000,
      message: 'I can come this weekend and fix it.',
    };

    it('should return 201 with created offer', async () => {
      offerService.createOffer.mockResolvedValue(makeOfferResponse());

      const res = await request(app.getHttpServer()).post('/offers').send(validBody);

      expect(res.status).toBe(201);
      expect(res.body.data.status).toBe(OfferStatus.ACTIVE);
    });

    it('should return 400 for missing needId', async () => {
      const res = await request(app.getHttpServer()).post('/offers').send({ price: 15000 });

      expect(res.status).toBe(400);
    });

    it('should return 400 for invalid needId (not UUID)', async () => {
      const res = await request(app.getHttpServer())
        .post('/offers')
        .send({ ...validBody, needId: 'not-a-uuid' });

      expect(res.status).toBe(400);
    });

    it('should return 400 for missing price', async () => {
      const res = await request(app.getHttpServer()).post('/offers').send({ needId: NEED_UUID });

      expect(res.status).toBe(400);
    });

    it('should return 400 for negative price', async () => {
      const res = await request(app.getHttpServer())
        .post('/offers')
        .send({ ...validBody, price: -100 });

      expect(res.status).toBe(400);
    });

    it('should return 400 for zero price', async () => {
      const res = await request(app.getHttpServer())
        .post('/offers')
        .send({ ...validBody, price: 0 });

      expect(res.status).toBe(400);
    });

    it('should return 400 for non-integer price', async () => {
      const res = await request(app.getHttpServer())
        .post('/offers')
        .send({ ...validBody, price: 150.5 });

      expect(res.status).toBe(400);
    });

    it('should return 400 for message exceeding 500 chars', async () => {
      const res = await request(app.getHttpServer())
        .post('/offers')
        .send({ ...validBody, message: 'a'.repeat(501) });

      expect(res.status).toBe(400);
    });

    it('should return 404 when need not found', async () => {
      offerService.createOffer.mockRejectedValue(
        new (require('@nestjs/common').NotFoundException)('Need not found'),
      );

      const res = await request(app.getHttpServer()).post('/offers').send(validBody);

      expect(res.status).toBe(404);
    });

    it('should return 400 when need is not open', async () => {
      offerService.createOffer.mockRejectedValue(
        new (require('@nestjs/common').BadRequestException)(
          'Cannot submit offer: need is not open',
        ),
      );

      const res = await request(app.getHttpServer()).post('/offers').send(validBody);

      expect(res.status).toBe(400);
    });

    it('should return 409 for duplicate offer', async () => {
      offerService.createOffer.mockRejectedValue(
        new (require('@nestjs/common').ConflictException)(
          'You already have an active offer for this need',
        ),
      );

      const res = await request(app.getHttpServer()).post('/offers').send(validBody);

      expect(res.status).toBe(409);
    });

    it('should accept offer without optional message', async () => {
      offerService.createOffer.mockResolvedValue(makeOfferResponse());

      const res = await request(app.getHttpServer())
        .post('/offers')
        .send({ needId: NEED_UUID, price: 15000 });

      expect(res.status).toBe(201);
    });
  });

  // ── GET /offers/me ────────────────────────────────────────────────────────

  describe('GET /offers/me', () => {
    it('should return 200 with paginated offers', async () => {
      offerService.getMyOffers.mockResolvedValue({
        data: [
          {
            id: OFFER_UUID,
            price: 15000,
            message: null,
            status: OfferStatus.ACTIVE,
            createdAt: '2026-04-07T10:00:00.000Z',
            need: {
              id: NEED_UUID,
              description: 'Need a plumber',
              categoryId: 'cat-1',
              status: NeedStatus.OPEN,
            },
          },
        ],
        meta: { nextCursor: null, hasNextPage: false },
      });

      const res = await request(app.getHttpServer()).get('/offers/me');

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
    });

    it('should return 404 when business not found', async () => {
      offerService.getMyOffers.mockRejectedValue(
        new (require('@nestjs/common').NotFoundException)('Business not found for this user'),
      );

      const res = await request(app.getHttpServer()).get('/offers/me');

      expect(res.status).toBe(404);
    });
  });

  // ── GET /offers/:id ───────────────────────────────────────────────────────

  describe('GET /offers/:id', () => {
    it('should return 200 with offer', async () => {
      offerService.getOfferById.mockResolvedValue(makeOfferResponse());

      const res = await request(app.getHttpServer()).get(`/offers/${OFFER_UUID}`);

      expect(res.status).toBe(200);
      expect(res.body.data.id).toBe(makeOfferResponse().id);
    });

    it('should return 400 for invalid UUID param', async () => {
      const res = await request(app.getHttpServer()).get('/offers/not-a-uuid');

      expect(res.status).toBe(400);
    });

    it('should return 404 when offer not found', async () => {
      offerService.getOfferById.mockRejectedValue(
        new (require('@nestjs/common').NotFoundException)('Offer not found'),
      );

      const res = await request(app.getHttpServer()).get(`/offers/${OFFER_UUID}`);

      expect(res.status).toBe(404);
    });

    it('should return 403 when user has no access', async () => {
      offerService.getOfferById.mockRejectedValue(
        new (require('@nestjs/common').ForbiddenException)('You do not have access to this offer'),
      );

      const res = await request(app.getHttpServer()).get(`/offers/${OFFER_UUID}`);

      expect(res.status).toBe(403);
    });

    it('should pass user role to service', async () => {
      offerService.getOfferById.mockResolvedValue(makeOfferResponse());
      currentUser = makeUser({ role: UserRole.END_USER });

      await request(app.getHttpServer()).get(`/offers/${OFFER_UUID}`);

      expect(offerService.getOfferById).toHaveBeenCalledWith(
        currentUser.id,
        UserRole.END_USER,
        OFFER_UUID,
      );
    });

    // In user mode the owner is the need's author, so the service has to match them against
    // `offer.need.userId` rather than against the business that made the offer.
    it('should pass the effective role for a business owner in user mode', async () => {
      offerService.getOfferById.mockResolvedValue(makeOfferResponse());
      currentUser = makeUser({ role: UserRole.BUSINESS_OWNER });
      currentGate = {
        role: UserRole.BUSINESS_OWNER,
        accountMode: 'user',
        effectiveRole: UserRole.END_USER,
      };

      await request(app.getHttpServer()).get(`/offers/${OFFER_UUID}`);

      expect(offerService.getOfferById).toHaveBeenCalledWith(
        currentUser.id,
        UserRole.END_USER,
        OFFER_UUID,
      );
    });
  });

  // ── POST /offers/:id/cancel ───────────────────────────────────────────────

  describe('POST /offers/:id/cancel', () => {
    it('should return 201 on successful cancel', async () => {
      offerService.cancelOffer.mockResolvedValue({
        id: OFFER_UUID,
        status: OfferStatus.CANCELLED,
        updatedAt: '2026-04-07T11:00:00.000Z',
      });

      const res = await request(app.getHttpServer()).post(`/offers/${OFFER_UUID}/cancel`);

      expect(res.status).toBe(201);
      expect(res.body.data.status).toBe(OfferStatus.CANCELLED);
    });

    it('should return 400 for invalid UUID param', async () => {
      const res = await request(app.getHttpServer()).post('/offers/not-a-uuid/cancel');

      expect(res.status).toBe(400);
    });

    it('should return 404 when offer not found', async () => {
      offerService.cancelOffer.mockRejectedValue(
        new (require('@nestjs/common').NotFoundException)('Offer not found'),
      );

      const res = await request(app.getHttpServer()).post(`/offers/${OFFER_UUID}/cancel`);

      expect(res.status).toBe(404);
    });

    it('should return 400 when offer cannot be cancelled', async () => {
      offerService.cancelOffer.mockRejectedValue(
        new (require('@nestjs/common').BadRequestException)(
          'Offer cannot be cancelled: status is ACCEPTED',
        ),
      );

      const res = await request(app.getHttpServer()).post(`/offers/${OFFER_UUID}/cancel`);

      expect(res.status).toBe(400);
    });
  });

  // ── POST /offers/:id/reject ───────────────────────────────────────────────

  describe('POST /offers/:id/reject', () => {
    it('should return 201 on successful reject', async () => {
      offerService.rejectOffer.mockResolvedValue({
        id: OFFER_UUID,
        status: OfferStatus.REJECTED,
        updatedAt: '2026-04-07T11:00:00.000Z',
      });

      const res = await request(app.getHttpServer()).post(`/offers/${OFFER_UUID}/reject`);

      expect(res.status).toBe(201);
      expect(res.body.data.status).toBe(OfferStatus.REJECTED);
    });

    it('should return 400 for invalid UUID param', async () => {
      const res = await request(app.getHttpServer()).post('/offers/not-a-uuid/reject');

      expect(res.status).toBe(400);
    });

    it('should return 404 when offer not found', async () => {
      offerService.rejectOffer.mockRejectedValue(
        new (require('@nestjs/common').NotFoundException)('Offer not found'),
      );

      const res = await request(app.getHttpServer()).post(`/offers/${OFFER_UUID}/reject`);

      expect(res.status).toBe(404);
    });

    it('should return 400 when offer cannot be rejected', async () => {
      offerService.rejectOffer.mockRejectedValue(
        new (require('@nestjs/common').BadRequestException)(
          'Offer cannot be rejected: status is ACCEPTED',
        ),
      );

      const res = await request(app.getHttpServer()).post(`/offers/${OFFER_UUID}/reject`);

      expect(res.status).toBe(400);
    });
  });

  // ── POST /offers/:id/accept ───────────────────────────────────────────────

  describe('POST /offers/:id/accept', () => {
    it('should return 201 on successful accept', async () => {
      offerService.acceptOffer.mockResolvedValue({
        id: OFFER_UUID,
        status: OfferStatus.ACCEPTED,
        needId: NEED_UUID,
        needStatus: NeedStatus.IN_PROGRESS,
      });

      const res = await request(app.getHttpServer()).post(`/offers/${OFFER_UUID}/accept`);

      expect(res.status).toBe(201);
      expect(res.body.data.status).toBe(OfferStatus.ACCEPTED);
      expect(res.body.data.needStatus).toBe(NeedStatus.IN_PROGRESS);
    });

    it('should return 400 for invalid UUID param', async () => {
      const res = await request(app.getHttpServer()).post('/offers/not-a-uuid/accept');

      expect(res.status).toBe(400);
    });

    it('should return 404 when offer not found', async () => {
      offerService.acceptOffer.mockRejectedValue(
        new (require('@nestjs/common').NotFoundException)('Offer not found'),
      );

      const res = await request(app.getHttpServer()).post(`/offers/${OFFER_UUID}/accept`);

      expect(res.status).toBe(404);
    });

    it('should return 403 when user does not own the need', async () => {
      offerService.acceptOffer.mockRejectedValue(
        new (require('@nestjs/common').ForbiddenException)('You do not have access to this need'),
      );

      const res = await request(app.getHttpServer()).post(`/offers/${OFFER_UUID}/accept`);

      expect(res.status).toBe(403);
    });

    it('should return 400 when need is not open', async () => {
      offerService.acceptOffer.mockRejectedValue(
        new (require('@nestjs/common').BadRequestException)('Need is not open'),
      );

      const res = await request(app.getHttpServer()).post(`/offers/${OFFER_UUID}/accept`);

      expect(res.status).toBe(400);
    });

    it('should return 409 on race condition (already accepted)', async () => {
      offerService.acceptOffer.mockRejectedValue(
        new (require('@nestjs/common').ConflictException)(
          'This need already has an accepted offer',
        ),
      );

      const res = await request(app.getHttpServer()).post(`/offers/${OFFER_UUID}/accept`);

      expect(res.status).toBe(409);
    });
  });
});
