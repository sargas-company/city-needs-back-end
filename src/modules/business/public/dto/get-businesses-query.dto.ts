import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  IsNumber,
  IsBoolean,
  MaxLength,
} from 'class-validator';
import { City, CITIES } from 'src/common/config/cities.config';
import { ToWholeNumber } from 'src/common/decorators/whole-number.decorator';
import { CursorPaginationQueryDto } from 'src/common/dto/cursor-pagination.dto';
import { MAX_BUSINESS_PRICE } from 'src/modules/business/business.constants';

import { BusinessSort } from './business-sort.enum';

export class GetBusinessesQueryDto extends CursorPaginationQueryDto {
  // ------------------------------------------------------------
  // SEARCH
  // ------------------------------------------------------------
  @ApiPropertyOptional({
    description: 'Search by service name (case-insensitive)',
    example: 'Grooming',
  })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({
    description:
      'Also return the "More options for your need" block: businesses offering services related to this text, excluding the cards of this page. First page only. Usually the same as `search`; on the need success screen, the need description.',
    example: 'basement renovation',
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  relatedSearch?: string;

  // ------------------------------------------------------------
  // CATEGORY
  // ------------------------------------------------------------
  @ApiPropertyOptional({
    description: 'Filter by category id',
    example: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({
    description: 'To fetch only google businesses',
    example: true,
  })
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  onlyGoogleBusinesses?: boolean;

  // ------------------------------------------------------------
  // CITY
  // ------------------------------------------------------------
  @ApiPropertyOptional({
    description: 'City filter',
    enum: Object.keys(CITIES),
    example: 'Saskatoon',
  })
  @IsOptional()
  @IsEnum(Object.keys(CITIES))
  city?: City;

  // ------------------------------------------------------------
  // PRICE FILTER (service-based with search, business-based without search)
  // ------------------------------------------------------------
  @ApiPropertyOptional({ example: 50, maximum: MAX_BUSINESS_PRICE })
  @IsOptional()
  @ToWholeNumber()
  @IsInt()
  @Min(0)
  @Max(MAX_BUSINESS_PRICE)
  priceMin?: number;

  @ApiPropertyOptional({ example: 200, maximum: MAX_BUSINESS_PRICE })
  @IsOptional()
  @ToWholeNumber()
  @IsInt()
  @Min(0)
  @Max(MAX_BUSINESS_PRICE)
  priceMax?: number;

  // ------------------------------------------------------------
  // SORT
  // ------------------------------------------------------------
  @ApiPropertyOptional({
    enum: BusinessSort,
    description: 'Sorting mode',
    default: BusinessSort.POPULAR,
  })
  @IsOptional()
  @IsEnum(BusinessSort)
  sort?: BusinessSort;

  // ------------------------------------------------------------
  // GEO (NEARBY)
  // ------------------------------------------------------------
  @ApiPropertyOptional({
    description: 'User latitude (required for nearby)',
    example: 52.1332,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  lat?: number;

  @ApiPropertyOptional({
    description: 'User longitude (required for nearby)',
    example: -106.67,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  lng?: number;

  // ------------------------------------------------------------
  // GEO RADIUS
  // ------------------------------------------------------------
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsEnum([1, 3, 5])
  withinKm?: 1 | 3 | 5;

  // ------------------------------------------------------------
  // OPEN NOW
  // ------------------------------------------------------------
  @ApiPropertyOptional({
    description:
      'Show only businesses that are open right now (based on business timezone and hours)',
    example: true,
  })
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  openNow?: boolean;

  // ------------------------------------------------------------
  // FLAGS
  // ------------------------------------------------------------
  @ApiPropertyOptional({ description: 'Best price shortcut (PRICE_ASC)' })
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  bestPrice?: boolean;

  @ApiPropertyOptional({ description: 'Top rated shortcut (TOP_RATED)' })
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  topRated?: boolean;

  // ------------------------------------------------------------
  // AVAILABILITY
  // ------------------------------------------------------------
  @ApiPropertyOptional({
    description: 'Availability date in business timezone (YYYY-MM-DD)',
    example: '2026-02-10',
  })
  @IsOptional()
  @IsString()
  availabilityDate?: string;

  @ApiPropertyOptional({
    description: 'Availability time in business timezone (HH:mm)',
    example: '14:30',
  })
  @IsOptional()
  @IsString()
  availabilityTime?: string;
}
