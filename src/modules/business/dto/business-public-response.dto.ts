import { ApiProperty } from '@nestjs/swagger';
import { BookingMode } from '@prisma/client';

export class BusinessPublicAddressDto {
  @ApiProperty()
  countryCode!: string;

  @ApiProperty()
  city!: string;

  @ApiProperty()
  state!: string;

  @ApiProperty()
  addressLine1!: string;

  @ApiProperty({ required: false })
  addressLine2?: string | null;

  @ApiProperty({ required: false })
  zip?: string | null;
}

export class BusinessPublicCategoryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty()
  slug!: string;
}

export class BusinessPublicLogoDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  url!: string;

  @ApiProperty()
  type!: string;
}

export class BusinessPublicHourDto {
  @ApiProperty({ description: '0 (Sunday) – 6 (Saturday)' })
  weekday!: number;

  @ApiProperty({ required: false, nullable: true })
  startTime!: string | null;

  @ApiProperty({ required: false, nullable: true })
  endTime!: string | null;

  @ApiProperty()
  isClosed!: boolean;

  @ApiProperty()
  is24h!: boolean;
}

export class BusinessPublicVideoDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ nullable: true })
  processedUrl!: string | null;

  @ApiProperty({ nullable: true })
  thumbnailUrl!: string | null;

  @ApiProperty({ nullable: true })
  durationSeconds!: number | null;

  @ApiProperty({ nullable: true })
  width!: number | null;

  @ApiProperty({ nullable: true })
  height!: number | null;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class BusinessPublicPhotoDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  url!: string;

  @ApiProperty()
  type!: string;
}

export class BusinessPublicResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty()
  phone!: string;

  @ApiProperty()
  email!: string;

  @ApiProperty({ nullable: true })
  price!: number | null;

  @ApiProperty()
  serviceOnSite!: boolean;

  @ApiProperty()
  serviceInStudio!: boolean;

  @ApiProperty()
  ratingAvg!: number;

  @ApiProperty()
  ratingCount!: number;

  @ApiProperty()
  timeZone!: string;

  @ApiProperty()
  status!: string;

  @ApiProperty({
    enum: BookingMode,
    description:
      'INSTANT — the booking is confirmed on creation. APPROVAL_REQUIRED — the business confirms it first.',
  })
  bookingMode!: BookingMode;

  @ApiProperty({ description: 'True when the business has an approved verification.' })
  isVerified!: boolean;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty({ type: BusinessPublicAddressDto, required: false, nullable: true })
  address!: BusinessPublicAddressDto | null;

  @ApiProperty({ type: BusinessPublicCategoryDto })
  category!: BusinessPublicCategoryDto;

  @ApiProperty({
    type: [BusinessPublicCategoryDto],
    description:
      'Other categories the business is found under, sorted by title. The main category is not repeated.',
  })
  additionalCategories!: BusinessPublicCategoryDto[];

  @ApiProperty({ type: BusinessPublicLogoDto, required: false, nullable: true })
  logo!: BusinessPublicLogoDto | null;

  @ApiProperty({ type: [BusinessPublicHourDto] })
  businessHours!: BusinessPublicHourDto[];

  @ApiProperty({ type: [BusinessPublicPhotoDto] })
  photos!: BusinessPublicPhotoDto[];

  @ApiProperty({ type: BusinessPublicVideoDto, required: false, nullable: true })
  video!: BusinessPublicVideoDto | null;
}
