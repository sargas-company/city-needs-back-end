// src/modules/review/review.service.ts
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { GamificationEventType, NeedStatus, Prisma, Review, User } from '@prisma/client';
import {
  CursorPaginationQueryDto,
  CursorPaginationResponseDto,
} from 'src/common/dto/cursor-pagination.dto';
import { PrismaService } from 'src/prisma/prisma.service';

import { CreateReviewDto } from './dto/create-review.dto';
import { ReviewListItemDto } from './dto/review-list-item.dto';
import { UpdateReviewDto } from './dto/update-review.dto';
import { GamificationService } from '../gamification/gamification.service';

/** The completed transaction a review is attached to. Exactly one of bookingId / needId is set. */
interface ReviewSource {
  bookingId: string | null;
  needId: string | null;
  offerId: string | null;
  businessId: string;
}

@Injectable()
export class ReviewService {
  private readonly logger = new Logger(ReviewService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly gamificationService: GamificationService,
  ) {}

  async createReview(user: User, dto: CreateReviewDto): Promise<Review> {
    const { rating, comment } = dto;

    let review: Review;
    try {
      review = await this.prisma.$transaction(async (tx) => {
        const source = dto.bookingId
          ? await this.resolveBookingSource(tx, user.id, dto.bookingId)
          : await this.resolveNeedSource(tx, user.id, dto.needId!);

        const review = await tx.review.create({
          data: {
            bookingId: source.bookingId,
            needId: source.needId,
            offerId: source.offerId,
            businessId: source.businessId,
            userId: user.id,
            rating,
            comment,
          },
        });

        await this.recalculateBusinessRating(tx, source.businessId);

        return review;
      });
    } catch (error) {
      // Two concurrent submissions both pass the `review` read above; the unique index on
      // bookingId / needId is what actually stops the second one.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new BadRequestException(
          dto.bookingId
            ? 'Review already exists for this booking'
            : 'Review already exists for this need',
        );
      }
      throw error;
    }

    // Need reviews deliberately earn no gamification points — there is no event type for them.
    if (review.bookingId) {
      try {
        await this.gamificationService.enqueueEvent(
          user.id,
          GamificationEventType.RATING_AFTER_BOOKING,
          `review:${review.id}:created`,
          {
            reviewId: review.id,
            bookingId: review.bookingId,
          },
        );
      } catch (error) {
        this.logger.error('Failed to enqueue RATING_AFTER_BOOKING gamification event', error);
      }
    }

    return review;
  }

  private async resolveBookingSource(
    tx: Prisma.TransactionClient,
    userId: string,
    bookingId: string,
  ): Promise<ReviewSource> {
    const booking = await tx.booking.findUnique({
      where: { id: bookingId },
      select: {
        id: true,
        status: true,
        userId: true,
        businessId: true,
        business: { select: { ownerUserId: true } },
        review: { select: { id: true } },
      },
    });

    if (!booking) {
      throw new NotFoundException('Booking not found');
    }

    if (booking.userId !== userId) {
      throw new ForbiddenException('You cannot review this booking');
    }

    // Self-bookings are blocked at creation; this also covers rows that predate that guard.
    if (booking.business.ownerUserId === userId) {
      throw new ForbiddenException('You cannot review your own business');
    }

    if (booking.status !== 'COMPLETED') {
      throw new BadRequestException('Booking is not completed');
    }

    if (booking.review) {
      throw new BadRequestException('Review already exists for this booking');
    }

    return { bookingId: booking.id, needId: null, offerId: null, businessId: booking.businessId };
  }

  private async resolveNeedSource(
    tx: Prisma.TransactionClient,
    userId: string,
    needId: string,
  ): Promise<ReviewSource> {
    const need = await tx.need.findUnique({
      where: { id: needId },
      select: {
        id: true,
        userId: true,
        status: true,
        selectedOffer: {
          select: { id: true, businessId: true, business: { select: { ownerUserId: true } } },
        },
        review: { select: { id: true } },
      },
    });

    if (!need) {
      throw new NotFoundException('Need not found');
    }

    if (need.userId !== userId) {
      throw new ForbiddenException('You cannot review this need');
    }

    if (need.status !== NeedStatus.COMPLETED) {
      throw new BadRequestException('Need is not completed');
    }

    if (!need.selectedOffer) {
      throw new BadRequestException('Need has no accepted offer');
    }

    // An owner answering their own need is blocked in OfferService.createOffer; checked again
    // here so self-offers that predate that guard cannot turn into a self-review.
    if (need.selectedOffer.business.ownerUserId === userId) {
      throw new ForbiddenException('You cannot review your own business');
    }

    if (need.review) {
      throw new BadRequestException('Review already exists for this need');
    }

    // The reviewed business is always the one whose offer was accepted — never taken from the body.
    return {
      bookingId: null,
      needId: need.id,
      offerId: need.selectedOffer.id,
      businessId: need.selectedOffer.businessId,
    };
  }

  async updateReview(user: User, reviewId: string, dto: UpdateReviewDto): Promise<Review> {
    const review = await this.prisma.review.findUnique({
      where: { id: reviewId },
    });

    if (!review) {
      throw new NotFoundException('Review not found');
    }

    if (review.userId !== user.id) {
      throw new ForbiddenException('You cannot edit this review');
    }

    const diffMs = Date.now() - review.createdAt.getTime();
    const HOURS_24 = 24 * 60 * 60 * 1000;

    if (diffMs > HOURS_24) {
      throw new BadRequestException('Review edit window has expired');
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.review.update({
        where: { id: reviewId },
        data: {
          rating: dto.rating,
          comment: dto.comment,
        },
      });

      if (dto.rating !== undefined) {
        await this.recalculateBusinessRating(tx, review.businessId);
      }

      return updated;
    });
  }

  async getBusinessReviewsCursor(
    businessId: string,
    query: CursorPaginationQueryDto,
  ): Promise<CursorPaginationResponseDto<ReviewListItemDto>> {
    const limit = query.limit ?? 10;

    const where = { businessId };

    const items = await this.prisma.review.findMany({
      where,
      take: limit + 1,
      ...(query.cursor && {
        cursor: { id: query.cursor },
        skip: 1,
      }),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: {
        user: {
          select: {
            username: true,
            avatar: {
              select: {
                url: true,
              },
            },
          },
        },
      },
    });

    const hasNextPage = items.length > limit;
    const data = hasNextPage ? items.slice(0, limit) : items;

    const nextCursor = hasNextPage ? data[data.length - 1].id : null;
    const totalCount = await this.prisma.review.count({ where });

    return {
      data: data.map(
        (r): ReviewListItemDto => ({
          id: r.id,
          rating: r.rating,
          comment: r.comment,
          createdAt: r.createdAt.toISOString(),
          authorName: r.user?.username ?? null,
          authorAvatar: r.user?.avatar?.url ?? null,
          source: r.bookingId ? 'BOOKING' : 'NEED',
        }),
      ),
      meta: {
        nextCursor,
        totalCount,
        totalPages: Math.ceil(totalCount / limit),
        hasNextPage,
      },
    };
  }

  private async recalculateBusinessRating(
    prisma: Prisma.TransactionClient | PrismaService,
    businessId: string,
  ): Promise<void> {
    const aggregate = await prisma.review.aggregate({
      where: { businessId },
      _avg: { rating: true },
      _count: { rating: true },
    });

    await prisma.business.update({
      where: { id: businessId },
      data: {
        ratingAvg: aggregate._avg.rating ?? 0,
        ratingCount: aggregate._count.rating,
      },
    });
  }
}
