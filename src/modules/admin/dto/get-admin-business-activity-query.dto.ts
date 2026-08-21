import { ApiPropertyOptional } from '@nestjs/swagger';
import { BusinessStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';

/** Literal value of `inactiveDays` that means "owner has never logged in at all". */
export const NEVER_ACTIVE = 'never';

export class GetAdminBusinessActivityQueryDto {
  @ApiPropertyOptional({
    description: 'Search by business name (case-insensitive)',
    example: 'Spa',
  })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ description: 'Filter by city', example: 'Saskatoon' })
  @IsOptional()
  @IsString()
  city?: string;

  @ApiPropertyOptional({ description: 'Filter by category ID' })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({ description: 'Filter by status', enum: BusinessStatus })
  @IsOptional()
  @IsEnum(BusinessStatus)
  status?: BusinessStatus;

  @ApiPropertyOptional({
    description:
      'Show only businesses whose owner logged in at least once and has been ' +
      'inactive for N+ days (1..365). Owners who never logged in are excluded. ' +
      `Pass '${NEVER_ACTIVE}' to keep only the owners who never logged in.`,
    example: 30,
  })
  @IsOptional()
  // Query params arrive as strings; keep the `never` literal intact and turn
  // everything else into a number so the numeric validators below can judge it.
  @Transform(({ value }) => {
    if (value === NEVER_ACTIVE) return NEVER_ACTIVE;
    const parsed = Number(value);
    return Number.isNaN(parsed) ? value : parsed;
  })
  @ValidateIf((dto: GetAdminBusinessActivityQueryDto) => dto.inactiveDays !== NEVER_ACTIVE)
  @IsInt()
  @Min(1)
  @Max(365)
  inactiveDays?: number | typeof NEVER_ACTIVE;

  @ApiPropertyOptional({
    description: 'Number of items to return',
    default: 20,
    minimum: 1,
    maximum: 50,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;

  @ApiPropertyOptional({ description: 'Cursor for pagination' })
  @IsOptional()
  @IsString()
  cursor?: string;
}
