// src/modules/business/dto/update-business-profile.dto.ts

import { ApiPropertyOptional } from '@nestjs/swagger';
import { BookingMode } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsInt,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Trim } from 'src/common/decorators/trim.decorator';
import { MAX_BUSINESS_PRICE } from 'src/modules/business/business.constants';
import { UpdateBusinessHoursDto } from 'src/modules/business-hours/dto/update-business-hours.dto';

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

  @ApiPropertyOptional({ type: [UpdateBusinessHoursDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UpdateBusinessHoursDto)
  businessHours?: UpdateBusinessHoursDto[];
}
