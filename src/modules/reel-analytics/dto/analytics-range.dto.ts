import { ApiProperty } from '@nestjs/swagger';
import { IsISO8601 } from 'class-validator';

export class AnalyticsRangeDto {
  @ApiProperty({ example: '2026-03-01' })
  @IsISO8601()
  from!: string;

  @ApiProperty({ example: '2026-03-17' })
  @IsISO8601()
  to!: string;
}
