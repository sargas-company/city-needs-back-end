import { ApiPropertyOptional } from '@nestjs/swagger';
import { GamificationEventType } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

export class GamificationHistoryQueryDto {
  @ApiPropertyOptional({
    description: 'Cursor to continue from',
    example: 'uuid-or-cursor-string',
  })
  @IsOptional()
  @IsUUID()
  cursor?: string;

  @ApiPropertyOptional({
    description: 'Max number of items to return',
    default: 20,
    minimum: 1,
    maximum: 100,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({
    description: 'Filter by event type',
    enum: GamificationEventType,
  })
  @IsOptional()
  @IsEnum(GamificationEventType)
  eventType?: GamificationEventType;
}
