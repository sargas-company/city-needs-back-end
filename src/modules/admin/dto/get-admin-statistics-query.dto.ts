import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString } from 'class-validator';

export enum AdminStatisticsDatePreset {
  TODAY = 'today',
  LAST_7_DAYS = '7days',
  THIS_MONTH = 'this_month',
  CUSTOM = 'custom',
  ALL = 'all',
}

export class GetAdminStatisticsQueryDto {
  @ApiPropertyOptional({
    description: 'Predefined date range preset',
    enum: AdminStatisticsDatePreset,
    default: AdminStatisticsDatePreset.LAST_7_DAYS,
  })
  @IsOptional()
  @IsEnum(AdminStatisticsDatePreset)
  datePreset?: AdminStatisticsDatePreset;

  @ApiPropertyOptional({
    description: 'Custom range start date (ISO 8601 or YYYY-MM-DD)',
    example: '2026-08-01',
  })
  @IsOptional()
  @IsString()
  startDate?: string;

  @ApiPropertyOptional({
    description: 'Custom range end date (ISO 8601 or YYYY-MM-DD)',
    example: '2026-08-31',
  })
  @IsOptional()
  @IsString()
  endDate?: string;

  @ApiPropertyOptional({
    description: 'Filter by city (e.g. Saskatoon or Regina)',
    example: 'Saskatoon',
  })
  @IsOptional()
  @IsString()
  city?: string;

  @ApiPropertyOptional({
    description: 'Filter by category ID',
  })
  @IsOptional()
  @IsString()
  categoryId?: string;
}
