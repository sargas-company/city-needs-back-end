import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { GamificationEventType, NeedStatus, Prisma, User } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { GamificationService } from '../../src/modules/gamification/gamification.service';
import { CreateReviewDto } from '../../src/modules/review/dto/create-review.dto';
import { ReviewService } from '../../src/modules/review/review.service';
import { PrismaService } from '../../src/prisma/prisma.service';

const USER_ID = 'user-uuid-1';
const OTHER_USER_ID = 'user-uuid-2';
const BUSINESS_ID = 'biz-uuid-1';
const BOOKING_ID = 'b3b1c8c4-4e5c-4d4f-9a4f-8c3f7a0a1234';
const NEED_ID = '5f0c2a8e-1d7b-4c3e-9b8a-2e4f6a1c9d07';
const OFFER_ID = 'offer-uuid-1';
const REVIEW_ID = 'review-uuid-1';

const user = { id: USER_ID } as User;

const makeNeedRow = (overrides = {}) => ({
  id: NEED_ID,
  userId: USER_ID,
  status: NeedStatus.COMPLETED,
  selectedOffer: {
    id: OFFER_ID,
    businessId: BUSINESS_ID,
    business: { ownerUserId: OTHER_USER_ID },
  },
  review: null,
  ...overrides,
});

const makeBookingRow = (overrides = {}) => ({
  id: BOOKING_ID,
  userId: USER_ID,
  status: 'COMPLETED',
  businessId: BUSINESS_ID,
  business: { ownerUserId: OTHER_USER_ID },
  review: null,
  ...overrides,
});

const makePrismaError = (code: string) =>
  new Prisma.PrismaClientKnownRequestError('error', { code, clientVersion: '0' });

describe('ReviewService.createReview', () => {
  let service: ReviewService;
  let prisma: {
    $transaction: jest.Mock;
    booking: { findUnique: jest.Mock };
    need: { findUnique: jest.Mock };
    review: { create: jest.Mock; aggregate: jest.Mock };
    business: { update: jest.Mock };
  };
  let gamificationService: { enqueueEvent: jest.Mock };

  beforeEach(async () => {
    prisma = {
      $transaction: jest.fn(),
      booking: { findUnique: jest.fn() },
      need: { findUnique: jest.fn() },
      review: {
        create: jest.fn((args: { data: object }) => ({ id: REVIEW_ID, ...args.data })),
        aggregate: jest.fn().mockResolvedValue({ _avg: { rating: 4 }, _count: { rating: 1 } }),
      },
      business: { update: jest.fn() },
    };
    prisma.$transaction.mockImplementation((cb: (tx: typeof prisma) => Promise<unknown>) =>
      cb(prisma),
    );
    gamificationService = { enqueueEvent: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReviewService,
        { provide: PrismaService, useValue: prisma },
        { provide: GamificationService, useValue: gamificationService },
      ],
    }).compile();

    service = module.get(ReviewService);
  });

  describe('need source', () => {
    it('reviews the business of the accepted offer and recalculates its rating', async () => {
      prisma.need.findUnique.mockResolvedValue(makeNeedRow());

      await service.createReview(user, { needId: NEED_ID, rating: 4, comment: 'Great' });

      expect(prisma.review.create).toHaveBeenCalledWith({
        data: {
          bookingId: null,
          needId: NEED_ID,
          offerId: OFFER_ID,
          businessId: BUSINESS_ID,
          userId: USER_ID,
          rating: 4,
          comment: 'Great',
        },
      });
      expect(prisma.business.update).toHaveBeenCalledWith({
        where: { id: BUSINESS_ID },
        data: { ratingAvg: 4, ratingCount: 1 },
      });
    });

    it('does not enqueue a gamification event', async () => {
      prisma.need.findUnique.mockResolvedValue(makeNeedRow());

      await service.createReview(user, { needId: NEED_ID, rating: 5 });

      expect(gamificationService.enqueueEvent).not.toHaveBeenCalled();
    });

    it.each([
      ['missing need', null, NotFoundException],
      ['need of another user', makeNeedRow({ userId: OTHER_USER_ID }), ForbiddenException],
      ['cancelled need', makeNeedRow({ status: NeedStatus.CANCELLED }), BadRequestException],
      ['in-progress need', makeNeedRow({ status: NeedStatus.IN_PROGRESS }), BadRequestException],
      ['need without accepted offer', makeNeedRow({ selectedOffer: null }), BadRequestException],
      ['already reviewed need', makeNeedRow({ review: { id: REVIEW_ID } }), BadRequestException],
      [
        'need whose accepted offer is from the reviewer’s own business',
        makeNeedRow({
          selectedOffer: {
            id: OFFER_ID,
            businessId: BUSINESS_ID,
            business: { ownerUserId: USER_ID },
          },
        }),
        ForbiddenException,
      ],
    ])('rejects %s', async (_, row, error) => {
      prisma.need.findUnique.mockResolvedValue(row);

      await expect(service.createReview(user, { needId: NEED_ID, rating: 5 })).rejects.toThrow(
        error,
      );
      expect(prisma.review.create).not.toHaveBeenCalled();
    });

    it('turns a unique-index race into a 400', async () => {
      prisma.need.findUnique.mockResolvedValue(makeNeedRow());
      prisma.review.create.mockRejectedValue(makePrismaError('P2002'));

      await expect(service.createReview(user, { needId: NEED_ID, rating: 5 })).rejects.toThrow(
        new BadRequestException('Review already exists for this need'),
      );
    });
  });

  describe('booking source', () => {
    it('creates the review and enqueues RATING_AFTER_BOOKING', async () => {
      prisma.booking.findUnique.mockResolvedValue(makeBookingRow());

      await service.createReview(user, { bookingId: BOOKING_ID, rating: 5 });

      expect(prisma.need.findUnique).not.toHaveBeenCalled();
      expect(prisma.review.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          bookingId: BOOKING_ID,
          needId: null,
          offerId: null,
          businessId: BUSINESS_ID,
        }),
      });
      expect(gamificationService.enqueueEvent).toHaveBeenCalledWith(
        USER_ID,
        GamificationEventType.RATING_AFTER_BOOKING,
        `review:${REVIEW_ID}:created`,
        { reviewId: REVIEW_ID, bookingId: BOOKING_ID },
      );
    });

    it('rejects a booking of the reviewer’s own business', async () => {
      prisma.booking.findUnique.mockResolvedValue(
        makeBookingRow({ business: { ownerUserId: USER_ID } }),
      );

      await expect(
        service.createReview(user, { bookingId: BOOKING_ID, rating: 5 }),
      ).rejects.toThrow(new ForbiddenException('You cannot review your own business'));
      expect(prisma.review.create).not.toHaveBeenCalled();
    });

    it('rejects a booking that is not completed', async () => {
      prisma.booking.findUnique.mockResolvedValue(makeBookingRow({ status: 'CONFIRMED' }));

      await expect(
        service.createReview(user, { bookingId: BOOKING_ID, rating: 5 }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});

describe('ReviewService.getBusinessReviewsCursor', () => {
  it('reports the source of each review', async () => {
    const createdAt = new Date('2026-09-18T10:00:00.000Z');
    const row = { rating: 5, comment: null, createdAt, user: null };
    const prisma = {
      review: {
        findMany: jest.fn().mockResolvedValue([
          { ...row, id: 'r1', bookingId: BOOKING_ID, needId: null },
          { ...row, id: 'r2', bookingId: null, needId: NEED_ID },
        ]),
        count: jest.fn().mockResolvedValue(2),
      },
    };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReviewService,
        { provide: PrismaService, useValue: prisma },
        { provide: GamificationService, useValue: { enqueueEvent: jest.fn() } },
      ],
    }).compile();

    const result = await module.get(ReviewService).getBusinessReviewsCursor(BUSINESS_ID, {});

    expect(result.data.map((r) => [r.id, r.source])).toEqual([
      ['r1', 'BOOKING'],
      ['r2', 'NEED'],
    ]);
  });
});

describe('CreateReviewDto', () => {
  const errorsFor = async (body: object) =>
    (await validate(plainToInstance(CreateReviewDto, body))).flatMap((e) =>
      Object.values(e.constraints ?? {}),
    );

  it.each([
    ['bookingId only', { bookingId: BOOKING_ID, rating: 5 }],
    ['needId only', { needId: NEED_ID, rating: 5 }],
  ])('accepts %s', async (_, body) => {
    expect(await errorsFor(body)).toEqual([]);
  });

  it.each([
    ['neither id', { rating: 5 }],
    ['both ids', { bookingId: BOOKING_ID, needId: NEED_ID, rating: 5 }],
  ])('rejects %s', async (_, body) => {
    expect(await errorsFor(body)).toContain('Provide exactly one of bookingId or needId');
  });

  it('rejects a non-uuid needId', async () => {
    expect(await errorsFor({ needId: 'nope', rating: 5 })).toContain('needId must be a UUID');
  });
});
