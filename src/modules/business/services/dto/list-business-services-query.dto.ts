import { ApiPropertyOptional } from '@nestjs/swagger';
import { BusinessServiceStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class ListBusinessServicesQueryDto {
  @ApiPropertyOptional({
    description: 'Filter by service status (active, disabled)',
    enum: ['active', 'disabled'],
  })
  @IsOptional()
  @Transform(({ value }: { value: string }) =>
    typeof value === 'string' ? value.toUpperCase() : value,
  )
  @IsEnum(BusinessServiceStatus)
  status?: BusinessServiceStatus;

  @ApiPropertyOptional({
    description: 'Cursor to continue from',
    example: 'uuid-or-cursor-string',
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
