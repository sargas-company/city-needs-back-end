// src/modules/onboarding/dto/onboarding-submit.dto.ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsEmail,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Trim } from 'src/common/decorators/trim.decorator';
import { MAX_BUSINESS_PRICE } from 'src/modules/business/business.constants';
import { UpdateBusinessHoursDto } from 'src/modules/business-hours/dto/update-business-hours.dto';
import { MAX_ADDITIONAL_CATEGORIES } from 'src/modules/categories/business-category-selection';

import { OnboardingAction } from '../types/onboarding.types';

export class AddressPayloadDto {
  @ApiProperty({ example: 'CA' })
  @IsString()
  countryCode!: string;

  @ApiProperty()
  @IsString()
  city!: string;

  @ApiProperty()
  @IsString()
  addressLine1!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  addressLine2?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  zip?: string;

  @ApiPropertyOptional({
    example: 50.4452,
    description: 'Latitude (required for BUSINESS_ADDRESS)',
  })
  @IsOptional()
  @IsNumber()
  lat?: number;

  @ApiPropertyOptional({
    example: -104.6189,
    description: 'Longitude (required for BUSINESS_ADDRESS)',
  })
  @IsOptional()
  @IsNumber()
  lng?: number;
}

export class CategoriesPayloadDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  categoryIds!: string[];
}

export class BusinessProfilePayloadDto {
  @ApiProperty()
  @Trim()
  @IsString()
  @IsNotEmpty()
  name!: string;

  @ApiProperty()
  @Trim()
  @IsString()
  @IsNotEmpty()
  description!: string;

  @ApiProperty({
    description: 'Phone number in digits only, without spaces. Example: 14375556666',
    example: '14375556666',
  })
  @IsString()
  @Matches(/^\d{10,15}$/, {
    message: 'phone must contain 10-15 digits (digits only, no spaces or symbols)',
  })
  phone!: string;

  @ApiProperty()
  @IsEmail()
  email!: string;

  @ApiPropertyOptional({
    example: 50,
    description: 'Required for all categories except Realtors',
    maximum: MAX_BUSINESS_PRICE,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_BUSINESS_PRICE)
  price?: number;

  @ApiProperty({
    description:
      'Main category. Must have no subcategories: pick a subcategory, or a top-level category without any',
  })
  @IsString()
  categoryId!: string;

  @ApiPropertyOptional({
    type: [String],
    description:
      'Other subcategories of the same category the business also offers. Duplicates and the main category are ignored. ' +
      `At most ${MAX_ADDITIONAL_CATEGORIES}`,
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

export class BusinessVerificationSubmitPayloadDto {
  @ApiProperty({ description: 'File id returned from POST /onboarding/verification-file' })
  @IsString()
  verificationFileId!: string;
}

export class OnboardingSubmitDto {
  @ApiProperty({ enum: OnboardingAction })
  @IsEnum(OnboardingAction)
  action!: OnboardingAction;

  @ApiPropertyOptional({ description: 'JSON payload for the action' })
  @IsOptional()
  payload?: any;
}
