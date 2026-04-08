import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsPositive, IsString, IsUUID, MaxLength } from 'class-validator';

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
  })
  @IsInt()
  @IsPositive()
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
}
