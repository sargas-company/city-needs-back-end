import { ApiPropertyOptional } from '@nestjs/swagger';
import { ReelStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class GetMyReelsQueryDto {
  @ApiPropertyOptional({
    description: 'Filter by reel status',
    enum: ReelStatus,
    example: 'ACTIVE',
  })
  @IsOptional()
  @IsEnum(ReelStatus)
  status?: ReelStatus;

  @ApiPropertyOptional({
    description: 'Cursor for pagination',
    example: 'opaque-cursor-string',
  })
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiPropertyOptional({
    description: 'Max number of items to return',
    default: 10,
    minimum: 1,
    maximum: 50,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}
