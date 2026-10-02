import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsPositive, IsString, IsUUID, Max, MaxLength } from 'class-validator';
import { MAX_PRICE_CENTS } from 'src/modules/business/business.constants';

export class CreateOfferDto {
  @ApiProperty({
    description: 'ID of the need to submit an offer for',
    example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
  })
  @IsUUID()
  needId!: string;

  @ApiProperty({
    description: 'Offered price in cents (e.g. 15000 = $150.00)',
    example: 15000,
    minimum: 1,
    maximum: MAX_PRICE_CENTS,
  })
  @IsInt()
  @IsPositive()
  @Max(MAX_PRICE_CENTS)
  price!: number;

  @ApiPropertyOptional({
    description: 'Optional message to the user',
    example: 'I can come this weekend and fix it within 2 hours.',
    maxLength: 500,
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  message?: string;

  @ApiPropertyOptional({
    description: 'What is included/excluded, conditions, extra charges',
    example: 'Includes parts and labour. Packing materials are charged separately.',
    maxLength: 2000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  details?: string;
}
