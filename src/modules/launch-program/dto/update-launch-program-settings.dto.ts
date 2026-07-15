import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsOptional, Min } from 'class-validator';

export class UpdateLaunchProgramSettingsDto {
  @ApiPropertyOptional({ description: 'Whether the launch program is enabled' })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({ description: 'Whether auto-trigger for locking business is enabled' })
  @IsOptional()
  @IsBoolean()
  autoTrigger?: boolean;

  @ApiPropertyOptional({ description: 'Target number of qualified opportunities for locking' })
  @IsOptional()
  @IsInt()
  @Min(1)
  opportunitiesTarget?: number;

  @ApiPropertyOptional({ description: 'Duration of free period in months' })
  @IsOptional()
  @IsInt()
  @Min(1)
  freePeriodMonths?: number;

  @ApiPropertyOptional({ description: 'Start date of the program' })
  @IsOptional()
  startedAt?: Date;
}
