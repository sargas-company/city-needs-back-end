import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { MAX_PRICE_CENTS } from 'src/modules/business/business.constants';

export class CreateBusinessServiceDto {
  @ApiProperty({
    example: 'Haircut',
    description: 'Service name',
    maxLength: 128,
  })
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  name!: string;

  @ApiProperty({
    example: 3000,
    description: 'Service price in smallest currency unit (e.g. cents, 0 for free)',
    minimum: 0,
    maximum: MAX_PRICE_CENTS,
  })
  @IsInt()
  @Min(0)
  @Max(MAX_PRICE_CENTS)
  price!: number;

  @ApiProperty({
    example: 60,
    description: 'Service duration in minutes',
    minimum: 1,
  })
  @IsInt()
  @Min(1)
  duration!: number;

  @ApiPropertyOptional({
    example: 0,
    description: 'Manual position in services list',
    minimum: 0,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  position?: number;
}
