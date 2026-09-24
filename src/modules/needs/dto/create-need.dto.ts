import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { NeedUrgency } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { MAX_PRICE_CENTS } from 'src/modules/business/business.constants';

export class CreateNeedDto {
  @ApiProperty({
    description:
      'Category the need belongs to: a top-level category (reaches its whole section) or one of ' +
      'its subcategories (reaches only that specialty). Must be available for selection.',
    example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
  })
  @IsUUID()
  categoryId!: string;

  @ApiProperty({
    description: 'Description of what the user needs',
    minLength: 10,
    maxLength: 1000,
    example: 'I need a plumber to fix a leaking pipe under my kitchen sink.',
  })
  @IsString()
  @MinLength(10)
  @MaxLength(1000)
  description!: string;

  @ApiPropertyOptional({
    description: 'Expected price in cents (e.g. 15000 = $150.00)',
    example: 15000,
    minimum: 1,
    maximum: MAX_PRICE_CENTS,
  })
  @IsOptional()
  @IsInt()
  @IsPositive()
  @Max(MAX_PRICE_CENTS)
  price?: number;

  @ApiPropertyOptional({
    description: 'Urgency level',
    enum: NeedUrgency,
    example: NeedUrgency.MEDIUM,
  })
  @IsOptional()
  @IsEnum(NeedUrgency)
  urgency?: NeedUrgency;

  @ApiPropertyOptional({
    description: 'Latitude. Must be provided together with lng.',
    example: 51.5074,
    minimum: -90,
    maximum: 90,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat?: number;

  @ApiPropertyOptional({
    description: 'Longitude. Must be provided together with lat.',
    example: -0.1278,
    minimum: -180,
    maximum: 180,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  lng?: number;
}
