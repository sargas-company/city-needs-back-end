import { ApiPropertyOptional } from '@nestjs/swagger';
import { FollowSource } from '@prisma/client';
import { IsEnum, IsOptional, IsUUID } from 'class-validator';

export class ToggleFollowDto {
  @ApiPropertyOptional({ enum: FollowSource, example: FollowSource.REEL })
  @IsOptional()
  @IsEnum(FollowSource)
  source?: FollowSource;

  @ApiPropertyOptional({ example: '550e8400-e29b-41d4-a716-446655440000' })
  @IsOptional()
  @IsUUID()
  reelId?: string;
}
