import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  Booking,
  BookingMode,
  BookingStatus,
  BusinessStatus,
  NotificationType,
  Prisma,
  User,
  UserRole,
} from '@prisma/client';
import { GamificationEventType } from '@prisma/client';
import { DateTime } from 'luxon';
import { BOOKING_OCCUPYING_STATUSES_SQL, bookingConfig } from 'src/common/config/booking.config';
import {
  CursorPaginationQueryDto,
  CursorPaginationResponseDto,
} from 'src/common/dto/cursor-pagination.dto';
import {
  assertInsideWorkInterval,
  formatToBusinessLocal,
  getBusinessWorkInterval,
  parseLocalDate,
  parseLocalDateTime,
} from 'src/common/utils/business-time.util';
import { NotificationsService } from 'src/modules/notifications/notifications.service';
import { PrismaService } from 'src/prisma/prisma.service';

import { BookingResponseDto } from './dto/booking-response.dto';
import { CancelBookingDto } from './dto/cancel-booking.dto';
import { CreateBookingDto } from './dto/create-booking.dto';
import { GetBusinessBookingsQueryDto } from './dto/get-business-bookings-query.dto';
import { ProposeTimeDto } from './dto/propose-time.dto';
import { UpdateBookingStatusDto } from './dto/update-booking-status.dto';
import { GamificationService } from '../gamification/gamification.service';

@Injectable()
export class BookingService {
  private readonly logger = new Logger(BookingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
    private readonly gamificationService: GamificationService,
  ) {}

  async createBooking(
    user: User,
    dto: CreateBookingDto,
    effectiveRole: UserRole,
  ): Promise<BookingResponseDto> {
    const { businessId, serviceIds, startAt } = dto;

    if (!serviceIds?.length) {
      throw new BadRequestException('serviceIds must not be empty');
    }

    // Only customers book. This reads the *effective* role so a business owner who flipped the
    // app into user mode can book like anyone else, while the same owner in business mode still
    // cannot. There is no RolesGuard on this controller, so this check is the only gate.
    if (effectiveRole !== UserRole.END_USER) {
      throw new ForbiddenException('Only end users can create bookings');
    }

    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      include: { businessHours: true },
    });

    if (!business) throw new NotFoundException('Business not found');
    if (business.status !== BusinessStatus.ACTIVE) {
      throw new BadRequestException('Business is not active');
    }

    // An owner in user mode passes the role check above, so this is what stops them booking their
    // own business — a self-booking would feed the booking stats, gamification and, once completed,
    // a review of their own business.
    if (business.ownerUserId === user.id) {
      throw new ForbiddenException('You cannot book your own business');
    }

    const timeZone = business.timeZone;
    const startLocal = parseLocalDateTime(startAt, timeZone);

    const services = await this.prisma.businessService.findMany({
      where: { id: { in: serviceIds }, businessId, status: 'ACTIVE' },
      orderBy: { position: 'asc' },
    });

    if (services.length !== serviceIds.length) {
      throw new BadRequestException('Some services are missing or inactive');
    }

    const totalDurationMinutes = services.reduce((s, x) => s + x.duration, 0);
    const endLocal = startLocal.plus({ minutes: totalDurationMinutes });

    const weekday = startLocal.weekday - 1;
    const businessHour = business.businessHours.find((h) => h.weekday === weekday);

    if (!businessHour) {
      throw new BadRequestException('Business is closed on this day');
    }

    const interval = getBusinessWorkInterval(startLocal, businessHour);
    assertInsideWorkInterval(startLocal, endLocal, interval);

    const nowLocal = DateTime.now().setZone(timeZone);
    if (startLocal <= nowLocal.plus({ minutes: bookingConfig.bufferMinutes })) {
      throw new BadRequestException('Selected time is in the past');
    }

    const startUtc = startLocal.toUTC();
    const endUtc = endLocal.toUTC();
    const startUtcMinusBuffer = startLocal.minus({ minutes: bookingConfig.bufferMinutes }).toUTC();

    // INSTANT skips the approval step entirely: the slot is taken the moment the
    // client books it. APPROVAL_REQUIRED is the default and the previous behaviour.
    const initialStatus =
      business.bookingMode === BookingMode.INSTANT
        ? BookingStatus.CONFIRMED
        : BookingStatus.PENDING;

    const booking = await this.prisma.$transaction(async (tx) => {
      const conflicts = await tx.$queryRawUnsafe<{ id: string }[]>(
        `
        SELECT id
        FROM bookings
        WHERE "businessId" = $1
          AND status IN (${BOOKING_OCCUPYING_STATUSES_SQL})
          AND "startAt" < $2
          AND "endAt" > $3
        FOR UPDATE
        `,
        businessId,
        endUtc.toJSDate(),
        startUtcMinusBuffer.toJSDate(),
      );

      if (conflicts.length > 0) {
        throw new BadRequestException('Time slot is no longer available');
      }

      const created = await tx.booking.create({
        data: {
          businessId,
          userId: user.id,
          startAt: startUtc.toJSDate(),
          endAt: endUtc.toJSDate(),
          status: initialStatus,
        },
      });

      for (const s of services) {
        await tx.bookingService.create({
          data: {
            bookingId: created.id,
            serviceId: s.id,
            name: s.name,
            price: s.price,
            duration: s.duration,
          },
        });
      }

      return created;
    });

    try {
      await this.notificationsService.sendToUser({
        userId: business.ownerUserId,
        type: NotificationType.BOOKING_CREATED,
        data: { bookingId: booking.id },
      });
    } catch (error) {
      this.logger.error('Failed to enqueue BOOKING_CREATED notification', error);
    }

    // In instant mode nobody calls updateStatusByOwner, so the client would never
    // learn the booking went through unless we confirm it here.
    if (initialStatus === BookingStatus.CONFIRMED) {
      try {
        await this.notificationsService.sendToUser({
          userId: booking.userId,
          type: NotificationType.BOOKING_CONFIRMED,
          data: { bookingId: booking.id },
        });
      } catch (error) {
        this.logger.error('Failed to enqueue BOOKING_CONFIRMED notification', error);
      }
    }

    try {
      await this.notificationsService.scheduleBookingReminders({
        id: booking.id,
        userId: booking.userId,
        startAt: booking.startAt,
      });
    } catch (error) {
      this.logger.error('Failed to schedule booking reminders', error);
    }

    return {
      id: booking.id,
      businessId: booking.businessId,
      userId: booking.userId,
      status: booking.status,
      startAt: formatToBusinessLocal(booking.startAt, timeZone),
      endAt: formatToBusinessLocal(booking.endAt, timeZone),
      totalDurationMinutes,
      serviceIds,
      createdAt: booking.createdAt.toISOString(),
    };
  }

  async cancelBooking(
    bookingId: string,
    actor: { userId: string; role: UserRole },
    dto: CancelBookingDto,
  ): Promise<BookingResponseDto> {
    const cancelBeforeMinutes = Number(process.env.BOOKING_CANCEL_MINUTES_BEFORE_START) || 60;

    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        business: true,
      },
    });

    if (!booking) {
      throw new NotFoundException('Booking not found');
    }

    if (booking.status === BookingStatus.CANCELLED || booking.status === BookingStatus.COMPLETED) {
      throw new BadRequestException('Booking cannot be cancelled');
    }

    const nowUtc = DateTime.utc();
    const startUtc = DateTime.fromJSDate(booking.startAt, { zone: 'utc' });

    if (nowUtc >= startUtc) {
      throw new BadRequestException('Booking has already started');
    }

    const cancelDeadline = startUtc.minus({ minutes: cancelBeforeMinutes });
    if (nowUtc >= cancelDeadline) {
      throw new BadRequestException(
        `Booking can be cancelled only ${cancelBeforeMinutes} minutes before start`,
      );
    }

    const isUserOwner = booking.userId === actor.userId;
    const isBusinessOwner =
      actor.role === 'BUSINESS_OWNER' && booking.business.ownerUserId === actor.userId;

    if (!isUserOwner && !isBusinessOwner) {
      throw new BadRequestException('You cannot cancel this booking');
    }

    const updated = await this.prisma.booking.update({
      where: { id: booking.id },
      data: {
        status: BookingStatus.CANCELLED,
        cancelledAt: new Date(),
        cancelledBy: actor.role,
        cancelReason: dto.reason ?? null,
      },
    });

    const notifyUserId = isUserOwner ? booking.business.ownerUserId : booking.userId;

    try {
      await this.notificationsService.sendToUser({
        userId: notifyUserId,
        type: NotificationType.BOOKING_CANCELLED,
        // The only booking push that can land on either side, so it says which one: the client
        // cancelling notifies the business, the business cancelling notifies the client.
        data: { bookingId: booking.id, accountMode: isUserOwner ? 'business' : 'user' },
      });
    } catch (error) {
      this.logger.error('Failed to enqueue BOOKING_CANCELLED notification', error);
    }

    try {
      await this.notificationsService.cancelBookingReminders(booking.id);
    } catch (error) {
      this.logger.error('Failed to cancel booking reminders', error);
    }

    return {
      id: updated.id,
      businessId: updated.businessId,
      userId: updated.userId,
      status: updated.status,
      startAt: updated.startAt.toISOString(),
      endAt: updated.endAt.toISOString(),
      totalDurationMinutes: Math.round(
        (updated.endAt.getTime() - updated.startAt.getTime()) / 60000,
      ),
      serviceIds: [],
      createdAt: updated.createdAt.toISOString(),
    };
  }

  async updateStatusByOwner(
    ownerUserId: string,
    bookingId: string,
    dto: UpdateBookingStatusDto,
  ): Promise<BookingResponseDto> {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        business: true,
        services: true,
      },
    });

    if (!booking) {
      throw new NotFoundException('Booking not found');
    }

    if (booking.business.ownerUserId !== ownerUserId) {
      throw new ForbiddenException('You do not own this business');
    }

    if (booking.status === BookingStatus.CANCELLED) {
      throw new BadRequestException('Cancelled booking cannot be updated');
    }

    if (booking.status === BookingStatus.COMPLETED) {
      throw new BadRequestException('Completed booking cannot be updated');
    }

    if (booking.status === BookingStatus.PENDING && dto.status === BookingStatus.COMPLETED) {
      throw new BadRequestException('Cannot complete booking without confirmation');
    }

    if (
      booking.status === BookingStatus.RESCHEDULE_PROPOSED &&
      dto.status === BookingStatus.COMPLETED
    ) {
      throw new BadRequestException('Cannot complete booking without confirmation');
    }

    if (booking.status === BookingStatus.CONFIRMED && dto.status === BookingStatus.PENDING) {
      throw new BadRequestException('Cannot revert booking status');
    }

    // Confirming out of RESCHEDULE_PROPOSED means the owner settled for the original
    // time after all, so the pending proposal has to go with it.
    const clearProposal =
      booking.status === BookingStatus.RESCHEDULE_PROPOSED
        ? {
            proposedStartAt: null,
            proposedEndAt: null,
            proposedAt: null,
            proposedByUserId: null,
          }
        : {};

    // Optimistic lock: update only if status hasn't changed since read
    const { count } = await this.prisma.booking.updateMany({
      where: { id: bookingId, status: booking.status },
      data: { status: dto.status, ...clearProposal },
    });

    if (count === 0) {
      throw new ConflictException('Booking status has already changed');
    }

    // Re-fetch updated booking for response
    const updated = await this.prisma.booking.findUniqueOrThrow({
      where: { id: bookingId },
    });

    // Enqueue gamification job only for CONFIRMED → COMPLETED
    if (dto.status === BookingStatus.COMPLETED) {
      try {
        await this.gamificationService.enqueueEvent(
          booking.userId,
          GamificationEventType.COMPLETED_BOOKING,
          `booking:${booking.id}:completed`,
          {
            bookingId: booking.id,
            businessId: booking.businessId,
          },
        );
      } catch (error) {
        this.logger.error('Failed to enqueue COMPLETED_BOOKING gamification event', error);
      }
    }

    if (dto.status === BookingStatus.CONFIRMED) {
      try {
        await this.notificationsService.sendToUser({
          userId: booking.userId,
          type: NotificationType.BOOKING_CONFIRMED,
          data: { bookingId: booking.id },
        });
      } catch (error) {
        this.logger.error('Failed to enqueue BOOKING_CONFIRMED notification', error);
      }
    }

    const totalDurationMinutes = booking.services.reduce((sum, s) => sum + s.duration, 0);

    return {
      id: updated.id,
      businessId: updated.businessId,
      userId: updated.userId,
      status: updated.status,
      startAt: updated.startAt.toISOString(),
      endAt: updated.endAt.toISOString(),
      totalDurationMinutes,
      serviceIds: booking.services.map((s) => s.serviceId),
      createdAt: updated.createdAt.toISOString(),
    };
  }

  /**
   * Business owner offers the customer another time instead of cancelling the booking.
   *
   * The original startAt / endAt stay untouched on purpose: they are what a declined
   * proposal falls back to. Only one proposal is alive at a time - calling this again
   * overwrites the previous one.
   */
  async proposeNewTime(
    ownerUserId: string,
    bookingId: string,
    dto: ProposeTimeDto,
  ): Promise<BookingResponseDto> {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        business: { include: { businessHours: true } },
        services: true,
      },
    });

    if (!booking) {
      throw new NotFoundException('Booking not found');
    }

    if (booking.business.ownerUserId !== ownerUserId) {
      throw new ForbiddenException('You do not own this business');
    }

    if (booking.status !== BookingStatus.PENDING) {
      throw new BadRequestException('Another time can be proposed only for a pending booking');
    }

    // The service composition is frozen in BookingService rows, so the duration is fixed:
    // the owner may only move the booking, not resize it.
    const totalDurationMinutes = booking.services.reduce((sum, s) => sum + s.duration, 0);

    const timeZone = booking.business.timeZone;
    const startLocal = parseLocalDateTime(dto.startAt, timeZone);
    const endLocal = startLocal.plus({ minutes: totalDurationMinutes });

    const weekday = startLocal.weekday - 1;
    const businessHour = booking.business.businessHours.find((h) => h.weekday === weekday);

    if (!businessHour) {
      throw new BadRequestException('Business is closed on this day');
    }

    const interval = getBusinessWorkInterval(startLocal, businessHour);
    assertInsideWorkInterval(startLocal, endLocal, interval);

    const nowLocal = DateTime.now().setZone(timeZone);
    if (startLocal <= nowLocal.plus({ minutes: bookingConfig.bufferMinutes })) {
      throw new BadRequestException('Selected time is in the past');
    }

    const proposedStartUtc = startLocal.toUTC();
    const proposedEndUtc = endLocal.toUTC();

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.assertSlotIsFree(tx, {
        businessId: booking.businessId,
        startLocal,
        endLocal,
        excludeBookingId: booking.id,
      });

      // Optimistic lock: the customer may have cancelled between the read and here.
      const { count } = await tx.booking.updateMany({
        where: { id: booking.id, status: BookingStatus.PENDING },
        data: {
          status: BookingStatus.RESCHEDULE_PROPOSED,
          proposedStartAt: proposedStartUtc.toJSDate(),
          proposedEndAt: proposedEndUtc.toJSDate(),
          proposedAt: new Date(),
          proposedByUserId: ownerUserId,
        },
      });

      if (count === 0) {
        throw new ConflictException('Booking status has already changed');
      }

      return tx.booking.findUniqueOrThrow({ where: { id: booking.id } });
    });

    try {
      await this.notificationsService.sendToUser({
        userId: booking.userId,
        type: NotificationType.BOOKING_RESCHEDULE_PROPOSED,
        data: { bookingId: booking.id },
      });
    } catch (error) {
      this.logger.error('Failed to enqueue BOOKING_RESCHEDULE_PROPOSED notification', error);
    }

    return this.toBookingResponse(updated, booking.services, timeZone);
  }

  /**
   * Customer takes the proposed time: it becomes the real time and the booking is confirmed.
   */
  async acceptReschedule(userId: string, bookingId: string): Promise<BookingResponseDto> {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { business: true, services: true },
    });

    if (!booking) {
      throw new NotFoundException('Booking not found');
    }

    if (booking.userId !== userId) {
      throw new ForbiddenException('This booking belongs to another user');
    }

    if (booking.status !== BookingStatus.RESCHEDULE_PROPOSED) {
      throw new BadRequestException('There is no proposed time for this booking');
    }

    if (!booking.proposedStartAt || !booking.proposedEndAt) {
      throw new BadRequestException('There is no proposed time for this booking');
    }

    const timeZone = booking.business.timeZone;
    const startLocal = DateTime.fromJSDate(booking.proposedStartAt, { zone: 'utc' }).setZone(
      timeZone,
    );
    const endLocal = DateTime.fromJSDate(booking.proposedEndAt, { zone: 'utc' }).setZone(timeZone);

    const nowLocal = DateTime.now().setZone(timeZone);
    if (startLocal <= nowLocal.plus({ minutes: bookingConfig.bufferMinutes })) {
      // The proposal sat unanswered until its own slot went by.
      await this.clearStaleProposal(booking.id);
      throw new BadRequestException(
        'The proposed time has already passed. The booking is back to pending, ' +
          'ask the business for another time',
      );
    }

    const result = await this.prisma.$transaction(async (tx) => {
      // Re-check: the slot was never reserved by the proposal itself, so somebody
      // else could have taken it between the proposal and this call.
      const taken = await this.findSlotConflicts(tx, {
        businessId: booking.businessId,
        startLocal,
        endLocal,
        excludeBookingId: booking.id,
      });

      if (taken.length > 0) {
        return { conflict: true as const };
      }

      const { count } = await tx.booking.updateMany({
        where: { id: booking.id, status: BookingStatus.RESCHEDULE_PROPOSED },
        data: {
          status: BookingStatus.CONFIRMED,
          startAt: booking.proposedStartAt!,
          endAt: booking.proposedEndAt!,
          proposedStartAt: null,
          proposedEndAt: null,
          proposedAt: null,
          proposedByUserId: null,
        },
      });

      if (count === 0) {
        throw new ConflictException('Booking status has already changed');
      }

      return {
        conflict: false as const,
        booking: await tx.booking.findUniqueOrThrow({ where: { id: booking.id } }),
      };
    });

    if (result.conflict) {
      // Drop the dead proposal outside the transaction so the booking survives as PENDING
      // and the business can propose something else.
      await this.clearStaleProposal(booking.id);
      throw new ConflictException(
        'The proposed time has just been taken by someone else. The booking is back to ' +
          'pending, ask the business for another time',
      );
    }

    const updated = result.booking;

    // Reminders were queued against the ORIGINAL start when the booking was created,
    // so they have to be dropped and re-queued against the new one.
    try {
      await this.notificationsService.cancelBookingReminders(updated.id);
      await this.notificationsService.scheduleBookingReminders({
        id: updated.id,
        userId: updated.userId,
        startAt: updated.startAt,
      });
    } catch (error) {
      this.logger.error('Failed to move booking reminders to the new time', error);
    }

    try {
      await this.notificationsService.sendToUser({
        userId: booking.business.ownerUserId,
        type: NotificationType.BOOKING_RESCHEDULE_ACCEPTED,
        data: { bookingId: booking.id },
      });
    } catch (error) {
      this.logger.error('Failed to enqueue BOOKING_RESCHEDULE_ACCEPTED notification', error);
    }

    return this.toBookingResponse(updated, booking.services, timeZone);
  }

  /**
   * Customer turns the proposed time down. The booking is NOT cancelled: it goes back to
   * PENDING with its original time, so the business can propose again or confirm the original.
   */
  async declineReschedule(userId: string, bookingId: string): Promise<BookingResponseDto> {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { business: true, services: true },
    });

    if (!booking) {
      throw new NotFoundException('Booking not found');
    }

    if (booking.userId !== userId) {
      throw new ForbiddenException('This booking belongs to another user');
    }

    if (booking.status !== BookingStatus.RESCHEDULE_PROPOSED) {
      throw new BadRequestException('There is no proposed time for this booking');
    }

    const { count } = await this.prisma.booking.updateMany({
      where: { id: booking.id, status: BookingStatus.RESCHEDULE_PROPOSED },
      data: {
        status: BookingStatus.PENDING,
        proposedStartAt: null,
        proposedEndAt: null,
        proposedAt: null,
        proposedByUserId: null,
      },
    });

    if (count === 0) {
      throw new ConflictException('Booking status has already changed');
    }

    // Reminders are deliberately left alone: startAt / endAt never moved, so the ones
    // queued at creation time are still the right ones.
    const updated = await this.prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });

    try {
      await this.notificationsService.sendToUser({
        userId: booking.business.ownerUserId,
        type: NotificationType.BOOKING_RESCHEDULE_DECLINED,
        data: { bookingId: booking.id },
      });
    } catch (error) {
      this.logger.error('Failed to enqueue BOOKING_RESCHEDULE_DECLINED notification', error);
    }

    return this.toBookingResponse(updated, booking.services, booking.business.timeZone);
  }

  /**
   * Locks every booking overlapping [start - buffer, end) and returns them. Must be called
   * inside a transaction - the FOR UPDATE lock is what keeps two callers off one slot.
   */
  private async findSlotConflicts(
    tx: Prisma.TransactionClient,
    params: {
      businessId: string;
      startLocal: DateTime;
      endLocal: DateTime;
      excludeBookingId: string;
    },
  ): Promise<{ id: string }[]> {
    const { businessId, startLocal, endLocal, excludeBookingId } = params;
    const startUtcMinusBuffer = startLocal.minus({ minutes: bookingConfig.bufferMinutes }).toUTC();

    return tx.$queryRawUnsafe<{ id: string }[]>(
      `
      SELECT id
      FROM bookings
      WHERE "businessId" = $1
        AND status IN (${BOOKING_OCCUPYING_STATUSES_SQL})
        AND "startAt" < $2
        AND "endAt" > $3
        AND id <> $4
      FOR UPDATE
      `,
      businessId,
      endLocal.toUTC().toJSDate(),
      startUtcMinusBuffer.toJSDate(),
      excludeBookingId,
    );
  }

  private async assertSlotIsFree(
    tx: Prisma.TransactionClient,
    params: {
      businessId: string;
      startLocal: DateTime;
      endLocal: DateTime;
      excludeBookingId: string;
    },
  ): Promise<void> {
    const conflicts = await this.findSlotConflicts(tx, params);

    if (conflicts.length > 0) {
      throw new BadRequestException('Time slot is no longer available');
    }
  }

  /** Drops a proposal that can no longer be accepted and leaves the booking alive as PENDING. */
  private async clearStaleProposal(bookingId: string): Promise<void> {
    await this.prisma.booking.updateMany({
      where: { id: bookingId, status: BookingStatus.RESCHEDULE_PROPOSED },
      data: {
        status: BookingStatus.PENDING,
        proposedStartAt: null,
        proposedEndAt: null,
        proposedAt: null,
        proposedByUserId: null,
      },
    });
  }

  private toBookingResponse(
    booking: Booking,
    services: { serviceId: string; duration: number }[],
    timeZone: string,
  ): BookingResponseDto {
    return {
      id: booking.id,
      businessId: booking.businessId,
      userId: booking.userId,
      status: booking.status,
      startAt: formatToBusinessLocal(booking.startAt, timeZone),
      endAt: formatToBusinessLocal(booking.endAt, timeZone),
      totalDurationMinutes: services.reduce((sum, s) => sum + s.duration, 0),
      serviceIds: services.map((s) => s.serviceId),
      createdAt: booking.createdAt.toISOString(),
      proposedStartAt: booking.proposedStartAt
        ? formatToBusinessLocal(booking.proposedStartAt, timeZone)
        : null,
      proposedEndAt: booking.proposedEndAt
        ? formatToBusinessLocal(booking.proposedEndAt, timeZone)
        : null,
    };
  }

  async getBusinessBookingsCursor(
    ownerUserId: string,
    query: GetBusinessBookingsQueryDto,
  ): Promise<CursorPaginationResponseDto<any>> {
    const business = await this.prisma.business.findUnique({
      where: { ownerUserId },
      select: { id: true, timeZone: true },
    });

    if (!business) {
      throw new NotFoundException('Business not found');
    }

    const limit = query.limit ?? 10;
    const where: any = {
      businessId: business.id,
    };

    // Filter by status
    if (query.status) {
      where.status = query.status;
    }

    // Filter by date (local business time)
    if (query.date) {
      const localDate = parseLocalDate(query.date, business.timeZone);
      const dayStart = localDate.startOf('day');
      const dayEnd = localDate.endOf('day');

      where.startAt = {
        gte: dayStart.toUTC().toJSDate(),
        lte: dayEnd.toUTC().toJSDate(),
      };
    }

    const items = await this.prisma.booking.findMany({
      where,
      take: limit + 1,
      ...(query.cursor && {
        cursor: {
          id: query.cursor,
        },
        skip: 1,
      }),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: {
        user: {
          select: {
            id: true,
            username: true,
            phone: true,
            avatar: {
              select: {
                id: true,
                url: true,
              },
            },
          },
        },
        services: {
          select: {
            serviceId: true,
            name: true,
            price: true,
            duration: true,
          },
        },
      },
    });

    const hasNextPage = items.length > limit;
    const data = hasNextPage ? items.slice(0, limit) : items;

    const nextCursor = hasNextPage ? data[data.length - 1].id : null;

    const totalCount = await this.prisma.booking.count({ where });

    return {
      data: data.map((b) => ({
        id: b.id,
        userId: b.userId,
        userName: b.user.username ?? undefined,
        userPhone: b.user.phone ?? undefined,
        userAvatar: b.user.avatar
          ? {
              id: b.user.avatar.id,
              url: b.user.avatar.url,
            }
          : null,
        status: b.status,
        startAt: formatToBusinessLocal(b.startAt, business.timeZone),
        endAt: formatToBusinessLocal(b.endAt, business.timeZone),
        proposedStartAt: b.proposedStartAt
          ? formatToBusinessLocal(b.proposedStartAt, business.timeZone)
          : null,
        proposedEndAt: b.proposedEndAt
          ? formatToBusinessLocal(b.proposedEndAt, business.timeZone)
          : null,
        createdAt: b.createdAt.toISOString(),
        services: b.services.map((s) => ({
          // The business service id, not the booking_services row id: clients feed this
          // back into /availability when rescheduling.
          id: s.serviceId,
          name: s.name,
          price: s.price,
          duration: s.duration,
        })),
        totalPrice: b.services.reduce((sum, s) => sum + s.price, 0),
      })),
      meta: {
        nextCursor,
        totalCount,
        totalPages: Math.ceil(totalCount / limit),
        hasNextPage,
      },
    };
  }

  async getMyBookingsCursor(
    userId: string,
    query: CursorPaginationQueryDto,
    options?: { withoutReview?: boolean },
  ): Promise<CursorPaginationResponseDto<any>> {
    const limit = query.limit ?? 10;

    const where: any = {
      userId,
      ...(options?.withoutReview && {
        status: BookingStatus.COMPLETED,
        review: { is: null },
      }),
    };

    const items = await this.prisma.booking.findMany({
      where,
      take: limit + 1,
      ...(query.cursor && {
        cursor: {
          id: query.cursor,
        },
        skip: 1,
      }),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: {
        review: { select: { id: true } },
        business: {
          select: {
            id: true,
            name: true,
            phone: true,
            timeZone: true,
            logo: {
              select: {
                id: true,
                url: true,
              },
            },
          },
        },
        services: {
          select: {
            serviceId: true,
            name: true,
            price: true,
            duration: true,
          },
        },
      },
    });

    const hasNextPage = items.length > limit;
    const data = hasNextPage ? items.slice(0, limit) : items;

    const nextCursor = hasNextPage ? data[data.length - 1].id : null;

    const totalCount = await this.prisma.booking.count({ where });

    return {
      data: data.map((b) => {
        const services = b.services.map((s) => ({
          // The business service id, not the booking_services row id: clients feed this
          // back into /availability when rescheduling.
          id: s.serviceId,
          name: s.name,
          price: s.price,
          duration: s.duration,
        }));

        const totalPrice = services.reduce((sum, s) => sum + s.price, 0);

        return {
          id: b.id,
          businessId: b.businessId,
          businessName: b.business.name,
          businessLogo: b.business.logo
            ? {
                id: b.business.logo.id,
                url: b.business.logo.url,
              }
            : null,
          businessPhone: b.business.phone,
          status: b.status,
          startAt: formatToBusinessLocal(b.startAt, b.business.timeZone),
          endAt: formatToBusinessLocal(b.endAt, b.business.timeZone),
          proposedStartAt: b.proposedStartAt
            ? formatToBusinessLocal(b.proposedStartAt, b.business.timeZone)
            : null,
          proposedEndAt: b.proposedEndAt
            ? formatToBusinessLocal(b.proposedEndAt, b.business.timeZone)
            : null,
          createdAt: b.createdAt.toISOString(),
          hasReview: Boolean(b.review),
          services,
          totalPrice,
        };
      }),
      meta: {
        nextCursor,
        totalCount,
        totalPages: Math.ceil(totalCount / limit),
        hasNextPage,
      },
    };
  }
}
