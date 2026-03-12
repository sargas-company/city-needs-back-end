import { ApiPropertyOptional } from '@nestjs/swagger';
import { ReelStatus } from '@prisma/client';
import { IsEnum, IsOptional } from 'class-validator';

export class GetMyReelQueryDto {
  @ApiPropertyOptional({
    description: 'Filter by reel status',
    enum: ReelStatus,
    example: 'ACTIVE',
  })
  @IsOptional()
  @IsEnum(ReelStatus)
  status?: ReelStatus;
}
