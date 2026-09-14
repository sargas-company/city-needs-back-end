// src/modules/booking/booking.controller.ts
import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { User, UserRole } from '@prisma/client';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { EffectiveRole } from 'src/common/decorators/effective-role.decorator';
import { DbUserAuthGuard } from 'src/common/guards/db-user-auth.guard';
import { successResponse } from 'src/common/utils/response.util';

import { BookingService } from './booking.service';
import { BookingListResponseDto } from './dto/booking-list-response.dto';
import { BookingResponseDto } from './dto/booking-response.dto';
import { CancelBookingDto } from './dto/cancel-booking.dto';
import { CreateBookingDto } from './dto/create-booking.dto';
import { GetMyBookingsQueryDto } from './dto/get-my-bookings-query.dto';
import { ProposeTimeDto } from './dto/propose-time.dto';
import { UpdateBookingStatusDto } from './dto/update-booking-status.dto';

@ApiTags('Booking')
@ApiBearerAuth()
@UseGuards(DbUserAuthGuard)
@Controller('bookings')
export class BookingController {
  constructor(private readonly bookingService: BookingService) {}

  @Post()
  @ApiOperation({
    summary: 'Create booking',
  })
  @ApiResponse({
    status: 201,
    description: 'Booking successfully created',
    type: BookingResponseDto,
  })
  async create(
    @CurrentUser() user: User,
    @EffectiveRole() effectiveRole: UserRole,
    @Body() dto: CreateBookingDto,
  ) {
    const booking = await this.bookingService.createBooking(user, dto, effectiveRole);

    return successResponse({ data: booking }, 201);
  }

  @Post(':id/cancel')
  @ApiOperation({ summary: 'Cancel booking' })
  @ApiParam({
    name: 'id',
    description: 'Booking ID',
    example: '6f559fed-0f11-4cf5-9831-4da96e0299ef',
  })
  @ApiResponse({
    status: 200,
    description: 'Booking successfully cancelled',
    type: BookingResponseDto,
  })
  async cancel(
    @CurrentUser() user: User,
    @EffectiveRole() effectiveRole: UserRole,
    @Param('id') bookingId: string,
    @Body() dto: CancelBookingDto,
  ) {
    // The effective role decides both sides of this: in user mode the owner can only cancel the
    // bookings they made as a customer, and `cancelledBy` is recorded as END_USER rather than
    // mislabelling a customer cancellation as coming from the business.
    const booking = await this.bookingService.cancelBooking(
      bookingId,
      {
        userId: user.id,
        role: effectiveRole,
      },
      dto,
    );

    return successResponse({ data: booking });
  }

  @Patch(':id/status')
  @ApiOperation({
    summary: 'Update booking status (business owner)',
  })
  @ApiResponse({
    status: 200,
    description: 'Booking status updated',
    type: BookingResponseDto,
  })
  async updateStatus(
    @CurrentUser() user: User,
    @Param('id') bookingId: string,
    @Body() dto: UpdateBookingStatusDto,
  ) {
    const booking = await this.bookingService.updateStatusByOwner(user.id, bookingId, dto);

    return successResponse({ data: booking });
  }

  @Post(':id/propose-time')
  @ApiOperation({
    summary: 'Propose another time for a booking (business owner)',
    description:
      'Moves a PENDING booking to RESCHEDULE_PROPOSED. The original startAt / endAt are kept ' +
      'untouched so a declined proposal has something to fall back to. Calling it again ' +
      'overwrites the previous proposal.',
  })
  @ApiParam({
    name: 'id',
    description: 'Booking ID',
    example: '6f559fed-0f11-4cf5-9831-4da96e0299ef',
  })
  @ApiResponse({
    status: 200,
    description: 'New time proposed',
    type: BookingResponseDto,
  })
  async proposeTime(
    @CurrentUser() user: User,
    @Param('id') bookingId: string,
    @Body() dto: ProposeTimeDto,
  ) {
    const booking = await this.bookingService.proposeNewTime(user.id, bookingId, dto);

    return successResponse({ data: booking });
  }

  @Post(':id/reschedule/accept')
  @ApiOperation({
    summary: 'Accept the proposed time (booking author)',
    description:
      'Moves the booking to CONFIRMED with startAt / endAt replaced by the proposed slot.',
  })
  @ApiParam({
    name: 'id',
    description: 'Booking ID',
    example: '6f559fed-0f11-4cf5-9831-4da96e0299ef',
  })
  @ApiResponse({
    status: 200,
    description: 'Proposed time accepted',
    type: BookingResponseDto,
  })
  async acceptReschedule(@CurrentUser() user: User, @Param('id') bookingId: string) {
    const booking = await this.bookingService.acceptReschedule(user.id, bookingId);

    return successResponse({ data: booking });
  }

  @Post(':id/reschedule/decline')
  @ApiOperation({
    summary: 'Decline the proposed time (booking author)',
    description:
      'Returns the booking to PENDING with its original time. The booking is NOT cancelled: ' +
      'the business can propose another time or confirm the original one.',
  })
  @ApiParam({
    name: 'id',
    description: 'Booking ID',
    example: '6f559fed-0f11-4cf5-9831-4da96e0299ef',
  })
  @ApiResponse({
    status: 200,
    description: 'Proposed time declined, booking is back to PENDING',
    type: BookingResponseDto,
  })
  async declineReschedule(@CurrentUser() user: User, @Param('id') bookingId: string) {
    const booking = await this.bookingService.declineReschedule(user.id, bookingId);

    return successResponse({ data: booking });
  }

  @Get('me')
  @ApiOperation({ summary: 'Get my bookings (cursor pagination)' })
  @ApiResponse({
    status: 200,
    description: 'List of user bookings',
    type: BookingListResponseDto,
  })
  async getMyBookings(@CurrentUser() user: User, @Query() query: GetMyBookingsQueryDto) {
    const result = await this.bookingService.getMyBookingsCursor(user.id, query, {
      withoutReview: query.withoutReview,
    });

    return successResponse(result);
  }
}
