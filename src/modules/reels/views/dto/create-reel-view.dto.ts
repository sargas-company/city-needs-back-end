import { AnalyticsSource } from '@prisma/client';
import { IsEnum, IsInt, IsOptional, IsString, Min } from 'class-validator';

export class CreateReelViewDto {
  @IsInt()
  @Min(0)
  watchTimeSec!: number;

  @IsOptional()
  @IsString()
  sessionId?: string;

  @IsOptional()
  @IsEnum(AnalyticsSource)
  source?: AnalyticsSource;
}
