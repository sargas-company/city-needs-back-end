import {
  BadRequestException,
  INestApplication,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { NeedStatus, NeedUrgency, OfferStatus, UserRole } from '@prisma/client';
import request from 'supertest';

import { DbUserAuthGuard } from '../../src/common/guards/db-user-auth.guard';
import { RolesGuard } from '../../src/common/guards/roles.guard';
import { AuthedRequestGate } from '../../src/common/types/request-content.type';
import { NeedController } from '../../src/modules/needs/need.controller';
import { NeedService } from '../../src/modules/needs/need.service';
import { OfferService } from '../../src/modules/offers/offer.service';

// ---------------------------------------------------------------------------
// Factories
// ---------------------------------------------------------------------------

const makeUser = (overrides = {}) => ({
  id: 'user-uuid-1',
  role: UserRole.END_USER,
  status: 'ACTIVE',
  ...overrides,
});

const makeNeedResponse = (overrides = {}) => ({
  id: 'need-uuid-1',
  userId: 'user-uuid-1',
  categoryId: 'cat-uuid-1',
  description: 'I need a plumber to fix a leaking pipe under my kitchen sink.',
  price: 15000,
  urgency: NeedUrgency.MEDIUM,
  lat: 51.5074,
  lng: -0.1278,
  status: NeedStatus.OPEN,
  selectedOfferId: null,
  expiresAt: '2026-04-08T10:00:00.000Z',
  createdAt: '2026-04-07T10:00:00.000Z',
  updatedAt: '2026-04-07T10:00:00.000Z',
  ...overrides,
});

const CATEGORY_UUID = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890';
const NEED_UUID = 'b2c3d4e5-f6a7-8901-bcde-f12345678901';
const OFFER_UUID = 'c3d4e5f6-a7b8-9012-cdef-123456789012';

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describe('NeedController (e2e)', () => {
  let app: INestApplication;
  let needService: {
    createNeed: jest.Mock;
    getMyNeeds: jest.Mock;
    getNearbyNeeds: jest.Mock;
    getNeedById: jest.Mock;
    cancelNeed: jest.Mock;
    submitFeedback: jest.Mock;
    completeNeed: jest.Mock;
  };
  let offerService: { getOffersForNeed: jest.Mock };
  let currentUser: ReturnType<typeof makeUser>;
  // `null` reproduces a build that predates X-Account-Mode: no gate on the request at all.
  let currentGate: Partial<AuthedRequestGate> | null;

  beforeEach(async () => {
    needService = {
      createNeed: jest.fn(),
      getMyNeeds: jest.fn(),
      getNearbyNeeds: jest.fn(),
      getNeedById: jest.fn(),
      cancelNeed: jest.fn(),
      submitFeedback: jest.fn(),
      completeNeed: jest.fn(),
    };
    offerService = { getOffersForNeed: jest.fn() };
    currentUser = makeUser();
    currentGate = null;

    const module: TestingModule = await Test.createTestingModule({
      controllers: [NeedController],
      providers: [
        { provide: NeedService, useValue: needService },
        { provide: OfferService, useValue: offerService },
      ],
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

  // ── POST /needs ───────────────────────────────────────────────────────────

  describe('POST /needs', () => {
    const validBody = {
      categoryId: CATEGORY_UUID,
      description: 'I need a plumber to fix a leaking pipe under my kitchen sink.',
      price: 15000,
      urgency: NeedUrgency.MEDIUM,
      lat: 51.5074,
      lng: -0.1278,
    };

    it('should return 201 with created need', async () => {
      const need = makeNeedResponse();
      needService.createNeed.mockResolvedValue(need);

      const res = await request(app.getHttpServer()).post('/needs').send(validBody);

      expect(res.status).toBe(201);
      expect(res.body.data.id).toBe(need.id);
      expect(res.body.data.status).toBe(NeedStatus.OPEN);
    });

    it('should return 400 for missing categoryId', async () => {
      const res = await request(app.getHttpServer())
        .post('/needs')
        .send({ ...validBody, categoryId: undefined });

      expect(res.status).toBe(400);
    });

    it('should return 400 for invalid categoryId (not UUID)', async () => {
      const res = await request(app.getHttpServer())
        .post('/needs')
        .send({ ...validBody, categoryId: 'not-a-uuid' });

      expect(res.status).toBe(400);
    });

    it('should return 400 for description shorter than 10 chars', async () => {
      const res = await request(app.getHttpServer())
        .post('/needs')
        .send({ ...validBody, description: 'short' });

      expect(res.status).toBe(400);
    });

    it('should return 400 for description longer than 1000 chars', async () => {
      const res = await request(app.getHttpServer())
        .post('/needs')
        .send({ ...validBody, description: 'a'.repeat(1001) });

      expect(res.status).toBe(400);
    });

    it('should return 400 for invalid urgency value', async () => {
      const res = await request(app.getHttpServer())
        .post('/needs')
        .send({ ...validBody, urgency: 'SUPER_URGENT' });

      expect(res.status).toBe(400);
    });

    it('should return 400 for negative price', async () => {
      const res = await request(app.getHttpServer())
        .post('/needs')
        .send({ ...validBody, price: -100 });

      expect(res.status).toBe(400);
    });

    it('should return 400 when service throws BadRequestException', async () => {
      needService.createNeed.mockRejectedValue(
        new (require('@nestjs/common').BadRequestException)(
          'lat and lng must be provided together',
        ),
      );

      const res = await request(app.getHttpServer())
        .post('/needs')
        .send({ ...validBody, lng: undefined });

      expect(res.status).toBe(400);
    });

    it('should accept request without optional fields', async () => {
      needService.createNeed.mockResolvedValue(makeNeedResponse());

      const res = await request(app.getHttpServer()).post('/needs').send({
        categoryId: CATEGORY_UUID,
        description: 'I need a plumber to fix a leaking pipe.',
      });

      expect(res.status).toBe(201);
    });
  });

  // ── GET /needs ────────────────────────────────────────────────────────────

  describe('GET /needs', () => {
    it('should return 200 with paginated list', async () => {
      needService.getMyNeeds.mockResolvedValue({
        data: [makeNeedResponse()],
        meta: { nextCursor: null, hasNextPage: false },
      });

      const res = await request(app.getHttpServer()).get('/needs');

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
    });

    it('should pass status filter to service as a single-item list', async () => {
      needService.getMyNeeds.mockResolvedValue({
        data: [],
        meta: { nextCursor: null, hasNextPage: false },
      });

      await request(app.getHttpServer()).get('/needs').query({ status: NeedStatus.CANCELLED });

      expect(needService.getMyNeeds).toHaveBeenCalledWith(
        currentUser.id,
        expect.objectContaining({ status: [NeedStatus.CANCELLED] }),
      );
    });

    it('should split a comma-separated status filter into a list', async () => {
      needService.getMyNeeds.mockResolvedValue({
        data: [],
        meta: { nextCursor: null, hasNextPage: false },
      });

      await request(app.getHttpServer())
        .get('/needs')
        .query({ status: 'OPEN,MATCHED,BUSINESS_RESPONDED' });

      expect(needService.getMyNeeds).toHaveBeenCalledWith(
        currentUser.id,
        expect.objectContaining({
          status: [NeedStatus.OPEN, NeedStatus.MATCHED, NeedStatus.BUSINESS_RESPONDED],
        }),
      );
    });

    it('should tolerate spaces and a trailing comma in the status list', async () => {
      needService.getMyNeeds.mockResolvedValue({
        data: [],
        meta: { nextCursor: null, hasNextPage: false },
      });

      await request(app.getHttpServer()).get('/needs').query({ status: 'OPEN, MATCHED,' });

      expect(needService.getMyNeeds).toHaveBeenCalledWith(
        currentUser.id,
        expect.objectContaining({ status: [NeedStatus.OPEN, NeedStatus.MATCHED] }),
      );
    });

    it('should treat an empty status param as no filter', async () => {
      needService.getMyNeeds.mockResolvedValue({
        data: [],
        meta: { nextCursor: null, hasNextPage: false },
      });

      const res = await request(app.getHttpServer()).get('/needs').query({ status: '' });

      expect(res.status).toBe(200);
      expect(needService.getMyNeeds).toHaveBeenCalledWith(
        currentUser.id,
        expect.objectContaining({ status: undefined }),
      );
    });

    it('should return 400 when the status list contains an unknown value', async () => {
      const res = await request(app.getHttpServer())
        .get('/needs')
        .query({ status: 'OPEN,NOT_A_STATUS' });

      expect(res.status).toBe(400);
      expect(needService.getMyNeeds).not.toHaveBeenCalled();
    });
  });

  // ── GET /needs/nearby ─────────────────────────────────────────────────────

  describe('GET /needs/nearby', () => {
    it('should return 200 with nearby needs', async () => {
      needService.getNearbyNeeds.mockResolvedValue({
        data: [{ id: NEED_UUID, description: 'Need help', distance: 1.2 }],
        meta: { nextCursor: null, hasNextPage: false },
      });

      const res = await request(app.getHttpServer()).get('/needs/nearby');

      expect(res.status).toBe(200);
      expect(res.body.data[0].distance).toBe(1.2);
    });

    it('should return 404 when service throws NotFoundException', async () => {
      needService.getNearbyNeeds.mockRejectedValue(
        new (require('@nestjs/common').NotFoundException)('Business not found'),
      );

      const res = await request(app.getHttpServer()).get('/needs/nearby');

      expect(res.status).toBe(404);
    });
  });

  // ── GET /needs/:id ────────────────────────────────────────────────────────

  describe('GET /needs/:id', () => {
    it('should return 200 with need', async () => {
      needService.getNeedById.mockResolvedValue(makeNeedResponse());

      const res = await request(app.getHttpServer()).get(`/needs/${NEED_UUID}`);

      expect(res.status).toBe(200);
      expect(res.body.data.id).toBe(makeNeedResponse().id);
    });

    it('should return 400 for invalid UUID param', async () => {
      const res = await request(app.getHttpServer()).get('/needs/not-a-uuid');

      expect(res.status).toBe(400);
    });

    it('should return 404 when service throws NotFoundException', async () => {
      needService.getNeedById.mockRejectedValue(
        new (require('@nestjs/common').NotFoundException)('Need not found'),
      );

      const res = await request(app.getHttpServer()).get(`/needs/${NEED_UUID}`);

      expect(res.status).toBe(404);
    });

    it('should pass user role to service', async () => {
      needService.getNeedById.mockResolvedValue(makeNeedResponse());
      currentUser = makeUser({ role: UserRole.BUSINESS_OWNER });

      await request(app.getHttpServer()).get(`/needs/${NEED_UUID}`);

      expect(needService.getNeedById).toHaveBeenCalledWith(
        currentUser.id,
        UserRole.BUSINESS_OWNER,
        NEED_UUID,
      );
    });

    // Without this the owner would be handed the marketplace view of a need they authored
    // themselves — "available in my service area?" instead of "here is my need".
    it('should pass the effective role for a business owner in user mode', async () => {
      needService.getNeedById.mockResolvedValue(makeNeedResponse());
      currentUser = makeUser({ role: UserRole.BUSINESS_OWNER });
      currentGate = {
        role: UserRole.BUSINESS_OWNER,
        accountMode: 'user',
        effectiveRole: UserRole.END_USER,
      };

      await request(app.getHttpServer()).get(`/needs/${NEED_UUID}`);

      expect(needService.getNeedById).toHaveBeenCalledWith(
        currentUser.id,
        UserRole.END_USER,
        NEED_UUID,
      );
    });
  });

  // ── POST /needs/:id/cancel ────────────────────────────────────────────────

  describe('POST /needs/:id/cancel', () => {
    it('should return 201 on successful cancel', async () => {
      needService.cancelNeed.mockResolvedValue({
        id: NEED_UUID,
        status: NeedStatus.CANCELLED,
        updatedAt: '2026-04-07T11:00:00.000Z',
      });

      const res = await request(app.getHttpServer()).post(`/needs/${NEED_UUID}/cancel`);

      expect(res.status).toBe(201);
      expect(res.body.data.status).toBe(NeedStatus.CANCELLED);
    });

    it('should return 400 for invalid UUID param', async () => {
      const res = await request(app.getHttpServer()).post('/needs/not-a-uuid/cancel');

      expect(res.status).toBe(400);
    });

    it('should return 404 when need not found', async () => {
      needService.cancelNeed.mockRejectedValue(
        new (require('@nestjs/common').NotFoundException)('Need not found'),
      );

      const res = await request(app.getHttpServer()).post(`/needs/${NEED_UUID}/cancel`);

      expect(res.status).toBe(404);
    });

    it('should return 400 when need cannot be cancelled', async () => {
      needService.cancelNeed.mockRejectedValue(
        new (require('@nestjs/common').BadRequestException)(
          'Need cannot be cancelled: status is IN_PROGRESS',
        ),
      );

      const res = await request(app.getHttpServer()).post(`/needs/${NEED_UUID}/cancel`);

      expect(res.status).toBe(400);
    });
  });

  // ── POST /needs/:id/feedback ─────────────────────────────────────────────

  describe('POST /needs/:id/feedback', () => {
    const validFeedback = {
      wasContacted: true,
      hiredBusiness: true,
      stillNeedHelp: false,
      comments: 'Great service!',
    };

    it('should return 201 on successful feedback submission', async () => {
      needService.submitFeedback.mockResolvedValue({
        id: 'fb-uuid-1234',
        needId: NEED_UUID,
        userId: currentUser.id,
        wasContacted: true,
        hiredBusiness: true,
        hiredBusinessId: null,
        stillNeedHelp: false,
        comments: 'Great service!',
        outcomeStatus: 'SOLVED',
        createdAt: '2026-08-26T10:00:00.000Z',
      });

      const res = await request(app.getHttpServer())
        .post(`/needs/${NEED_UUID}/feedback`)
        .send(validFeedback);

      expect(res.status).toBe(201);
      expect(res.body.data.outcomeStatus).toBe('SOLVED');
      expect(needService.submitFeedback).toHaveBeenCalledWith(
        currentUser.id,
        NEED_UUID,
        validFeedback,
      );
    });

    it('should return 400 for invalid UUID param', async () => {
      const res = await request(app.getHttpServer())
        .post('/needs/invalid-uuid/feedback')
        .send(validFeedback);

      expect(res.status).toBe(400);
    });

    it('should return 400 for missing boolean fields', async () => {
      const res = await request(app.getHttpServer())
        .post(`/needs/${NEED_UUID}/feedback`)
        .send({ comments: 'Only comments' });

      expect(res.status).toBe(400);
    });
  });

  // ── POST /needs/:id/complete ──────────────────────────────────────────────

  describe('POST /needs/:id/complete', () => {
    it('should return 201 on successful complete', async () => {
      needService.completeNeed.mockResolvedValue({
        id: NEED_UUID,
        status: NeedStatus.COMPLETED,
        updatedAt: '2026-04-07T11:00:00.000Z',
      });

      const res = await request(app.getHttpServer()).post(`/needs/${NEED_UUID}/complete`);

      expect(res.status).toBe(201);
      expect(res.body.data.status).toBe(NeedStatus.COMPLETED);
      expect(needService.completeNeed).toHaveBeenCalledWith('user-uuid-1', NEED_UUID);
    });

    it('should return 400 for invalid UUID param', async () => {
      const res = await request(app.getHttpServer()).post('/needs/not-a-uuid/complete');

      expect(res.status).toBe(400);
    });

    it('should return 404 when need not found', async () => {
      needService.completeNeed.mockRejectedValue(new NotFoundException('Need not found'));

      const res = await request(app.getHttpServer()).post(`/needs/${NEED_UUID}/complete`);

      expect(res.status).toBe(404);
    });

    it('should return 400 when need is not in progress', async () => {
      needService.completeNeed.mockRejectedValue(
        new BadRequestException('Need cannot be completed: status is OPEN'),
      );

      const res = await request(app.getHttpServer()).post(`/needs/${NEED_UUID}/complete`);

      expect(res.status).toBe(400);
    });
  });

  // ── GET /needs/:id/offers ─────────────────────────────────────────────────

  describe('GET /needs/:id/offers', () => {
    it('should return 200 with offers list', async () => {
      offerService.getOffersForNeed.mockResolvedValue({
        data: [{ id: OFFER_UUID, price: 15000, status: OfferStatus.ACTIVE }],
        meta: { nextCursor: null, hasNextPage: false, totalCount: 1 },
      });

      const res = await request(app.getHttpServer()).get(`/needs/${NEED_UUID}/offers`);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.meta.totalCount).toBe(1);
    });

    it('should return 403 when user does not own the need', async () => {
      offerService.getOffersForNeed.mockRejectedValue(
        new (require('@nestjs/common').ForbiddenException)('You do not have access to this need'),
      );

      const res = await request(app.getHttpServer()).get(`/needs/${NEED_UUID}/offers`);

      expect(res.status).toBe(403);
    });

    it('should return 400 for invalid UUID param', async () => {
      const res = await request(app.getHttpServer()).get('/needs/not-a-uuid/offers');

      expect(res.status).toBe(400);
    });
  });
});
