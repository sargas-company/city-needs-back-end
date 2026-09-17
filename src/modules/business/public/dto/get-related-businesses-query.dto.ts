import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const RELATED_BUSINESSES_DEFAULT_LIMIT = 5;
export const RELATED_BUSINESSES_MAX_LIMIT = 10;
export const RELATED_BUSINESSES_MAX_EXCLUDE = 20;

export class GetRelatedBusinessesQueryDto {
  @ApiProperty({
    description: 'What the user searched for; expanded through the service relations dictionary',
    example: 'basement renovation',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  search!: string;

  @ApiPropertyOptional({
    description: 'User latitude. With lng, results are ordered by distance',
    example: 52.1332,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  lat?: number;

  @ApiPropertyOptional({
    description: 'User longitude. With lat, results are ordered by distance',
    example: -106.67,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  lng?: number;

  @ApiPropertyOptional({
    description: 'Limit results to this radius, requires lat & lng',
    enum: [1, 3, 5],
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsEnum([1, 3, 5])
  withinKm?: 1 | 3 | 5;

  @ApiPropertyOptional({
    description:
      'Business ids already shown in the exact results. Comma-separated list or a repeated parameter.',
    type: [String],
    maxItems: RELATED_BUSINESSES_MAX_EXCLUDE,
    example: 'cee78984-4c94-402b-8df8-d1ba094a5d0a,31cdfb38-8d81-4ac1-a285-a72d9504dd71',
  })
  @IsOptional()
  @Transform(({ value }) => {
    const raw: unknown = value;
    const parts = typeof raw === 'string' ? raw.split(',') : raw;
    // Anything that is not a list is handed to @IsArray untouched, so it fails validation.
    if (!Array.isArray(parts)) {
      return raw;
    }
    // Tolerate spaces after commas and a trailing comma.
    return parts
      .map((part: unknown) => (typeof part === 'string' ? part.trim() : part))
      .filter((part) => part !== '');
  })
  @IsArray()
  @ArrayMaxSize(RELATED_BUSINESSES_MAX_EXCLUDE)
  @IsUUID(undefined, { each: true })
  exclude?: string[];

  @ApiPropertyOptional({
    description: 'Max number of items to return',
    default: RELATED_BUSINESSES_DEFAULT_LIMIT,
    minimum: 1,
    maximum: RELATED_BUSINESSES_MAX_LIMIT,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(RELATED_BUSINESSES_MAX_LIMIT)
  limit?: number;
}
