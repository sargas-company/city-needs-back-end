// src/modules/business/dto/business-profile.dto.ts
import { ApiProperty } from '@nestjs/swagger';
import { BookingMode, ServiceAreaType } from '@prisma/client';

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

  @ApiProperty({ description: 'Main category' })
  categoryId!: string;

  @ApiProperty({
    type: [String],
    description: 'Other subcategories of the same category the business also offers',
  })
  additionalCategoryIds!: string[];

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

  @ApiProperty({
    enum: ServiceAreaType,
    description:
      'RADIUS — the business serves needs within serviceRadiusKm of its own location. REMOTE — geography is ignored.',
  })
  serviceAreaType!: ServiceAreaType;

  @ApiProperty({
    description: 'Service radius in km. Ignored by matching while serviceAreaType is REMOTE.',
  })
  serviceRadiusKm!: number;

  @ApiProperty()
  acceptsLongDistance!: boolean;
}
