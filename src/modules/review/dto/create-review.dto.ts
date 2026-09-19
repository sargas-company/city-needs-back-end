// src/modules/review/dto/create-review.dto.ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  Validate,
  ValidateIf,
} from 'class-validator';

import { ExactlyOneReviewSource } from '../validators/exactly-one-review-source.validator';

export class CreateReviewDto {
  @ApiPropertyOptional({
    description: 'Completed booking being reviewed. Exactly one of bookingId / needId is required',
    example: 'b3b1c8c4-4e5c-4d4f-9a4f-8c3f7a0a1234',
  })
  // The source check hangs off bookingId, so it also runs when both ids are missing —
  // a plain @IsOptional() would skip it.
  @ValidateIf((o: CreateReviewDto) => o.bookingId != null || o.needId == null)
  @Validate(ExactlyOneReviewSource)
  @IsUUID()
  bookingId?: string;

  @ApiPropertyOptional({
    description: 'Completed need being reviewed. Exactly one of bookingId / needId is required',
    example: '5f0c2a8e-1d7b-4c3e-9b8a-2e4f6a1c9d07',
  })
  @IsOptional()
  @IsUUID()
  needId?: string;

  @ApiProperty({
    description: 'Rating from 1 to 5',
    example: 5,
    minimum: 1,
    maximum: 5,
  })
  @IsInt()
  @Min(1)
  @Max(5)
  rating!: number;

  @ApiPropertyOptional({
    description: 'Optional short review comment',
    maxLength: 500,
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;
}
