// src/modules/business/dto/business-profile.dto.ts
import { ApiProperty } from '@nestjs/swagger';
import { BookingMode } from '@prisma/client';

export class BusinessProfileDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  phone!: string;

  @ApiProperty({ nullable: true })
  price!: number | null;

  @ApiProperty()
  description!: string;

  @ApiProperty()
  serviceOnSite!: boolean;

  @ApiProperty()
  serviceInStudio!: boolean;

  @ApiProperty({
    enum: BookingMode,
    description:
      'INSTANT — bookings are confirmed automatically. APPROVAL_REQUIRED — the owner confirms each booking.',
  })
  bookingMode!: BookingMode;
}
