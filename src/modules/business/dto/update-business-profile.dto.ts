// src/modules/business/dto/update-business-profile.dto.ts

import { ApiPropertyOptional } from '@nestjs/swagger';
import { BookingMode, ServiceAreaType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsInt,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Trim } from 'src/common/decorators/trim.decorator';
import {
  LONG_DISTANCE_THRESHOLD_KM,
  MAX_BUSINESS_PRICE,
  MAX_SERVICE_RADIUS_KM,
} from 'src/modules/business/business.constants';
import { UpdateBusinessHoursDto } from 'src/modules/business-hours/dto/update-business-hours.dto';
import { MAX_ADDITIONAL_CATEGORIES } from 'src/modules/categories/business-category-selection';

export class UpdateBusinessProfileDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Trim()
  @IsString()
  @IsNotEmpty()
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  phone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Trim()
  @IsString()
  @IsNotEmpty()
  description?: string;

  @ApiPropertyOptional({ description: 'Provides on-site services' })
  @IsOptional()
  @IsBoolean()
  serviceOnSite?: boolean;

  @ApiPropertyOptional({ description: 'Provides services in studio' })
  @IsOptional()
  @IsBoolean()
  serviceInStudio?: boolean;

  @ApiPropertyOptional({
    description: 'Average service price per hour. Nullable only for Realtors businesses.',
    example: 80,
    nullable: true,
    maximum: MAX_BUSINESS_PRICE,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_BUSINESS_PRICE)
  price?: number | null;

  @ApiPropertyOptional({
    enum: BookingMode,
    description:
      'INSTANT — bookings are confirmed automatically. APPROVAL_REQUIRED — you confirm each booking. Only affects new bookings; pending ones still need manual approval.',
  })
  @IsOptional()
  @IsEnum(BookingMode)
  bookingMode?: BookingMode;

  @ApiPropertyOptional({
    enum: ServiceAreaType,
    description:
      'RADIUS — the business serves needs within serviceRadiusKm of its own location. REMOTE — geography is ignored, the business sees needs of its category anywhere.',
  })
  @IsOptional()
  @IsEnum(ServiceAreaType)
  serviceAreaType?: ServiceAreaType;

  @ApiPropertyOptional({
    description: `Service radius in km. Values above ${LONG_DISTANCE_THRESHOLD_KM} require acceptsLongDistance. Kept (but ignored by matching) while serviceAreaType is REMOTE.`,
    example: 20,
    minimum: 1,
    maximum: MAX_SERVICE_RADIUS_KM,
  })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(MAX_SERVICE_RADIUS_KM)
  serviceRadiusKm?: number;

  @ApiPropertyOptional({
    description: `Opt-in required to set a service radius above ${LONG_DISTANCE_THRESHOLD_KM} km.`,
  })
  @IsOptional()
  @IsBoolean()
  acceptsLongDistance?: boolean;

  @ApiPropertyOptional({
    description:
      'New main category. Must have no subcategories: a subcategory, or a top-level category without any. ' +
      'Omitted while additionalCategoryIds is sent — the current main category is kept. ' +
      'An approved verification or an admin waiver survives the change. Moving into a category that ' +
      'requires verification without either answers 409 CATEGORY_REQUIRES_VERIFICATION.',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  categoryId?: string;

  @ApiPropertyOptional({
    type: [String],
    description:
      'Full replacement of the other subcategories of the same category the business also offers. ' +
      'Omitted while categoryId is sent — the business keeps no additional categories. ' +
      'Duplicates and the main category are ignored. ' +
      `At most ${MAX_ADDITIONAL_CATEGORIES}.`,
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  additionalCategoryIds?: string[];

  @ApiPropertyOptional({ type: [UpdateBusinessHoursDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UpdateBusinessHoursDto)
  businessHours?: UpdateBusinessHoursDto[];
}
