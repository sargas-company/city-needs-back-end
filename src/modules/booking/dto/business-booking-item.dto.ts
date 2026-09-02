// src/modules/booking/dto/business-booking-item.dto.ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BookingStatus } from '@prisma/client';

import { BookingServiceItemDto } from './booking-service-item.dto';

export class UserAvatarDto {
  @ApiProperty({ example: 'file-uuid' })
  id!: string;

  @ApiProperty({ example: 'https://example.com/avatar.png' })
  url!: string;
}

export class BusinessBookingItemDto {
  @ApiProperty({ example: 'booking-uuid' })
  id!: string;

  @ApiProperty({ example: 'user-uuid' })
  userId!: string;

  @ApiPropertyOptional({ example: 'John Doe' })
  userName?: string;

  @ApiPropertyOptional({ example: '+1234567890' })
  userPhone?: string;

  @ApiPropertyOptional({ type: UserAvatarDto, nullable: true })
  userAvatar?: UserAvatarDto | null;

  @ApiProperty({ enum: BookingStatus })
  status!: BookingStatus;

  @ApiProperty({ example: '2026-02-20T14:00:00.000Z' })
  startAt!: string;

  @ApiProperty({ example: '2026-02-20T15:00:00.000Z' })
  endAt!: string;

  @ApiPropertyOptional({
    description:
      'Start of the time the business proposed instead of startAt, in business local time. ' +
      'Set only while the booking is RESCHEDULE_PROPOSED.',
    example: '2026-02-21T14:30',
    nullable: true,
  })
  proposedStartAt!: string | null;

  @ApiPropertyOptional({
    description: 'End of the proposed time, in business local time.',
    example: '2026-02-21T15:30',
    nullable: true,
  })
  proposedEndAt!: string | null;

  @ApiProperty({ example: '2026-02-10T09:30:00.000Z' })
  createdAt!: string;

  @ApiProperty({
    description: 'List of services included in this booking',
    type: [BookingServiceItemDto],
  })
  services!: BookingServiceItemDto[];

  @ApiProperty({
    description: 'Total price of all services',
    example: 5000,
  })
  totalPrice!: number;
}
