// src/modules/business/dto/submit-verification.dto.ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class SubmitVerificationDto {
  @ApiProperty({
    description: 'ID of the verification document file',
    example: '550e8400-e29b-41d4-a716-446655440000',
  })
  @IsString()
  @IsNotEmpty()
  verificationFileId!: string;

  @ApiPropertyOptional({
    description:
      'Main category to move the business to once this verification is approved. Only for a ' +
      'category that requires verification: the profile edit refuses that move without an ' +
      'approved verification (409 CATEGORY_REQUIRES_VERIFICATION). Omit for a plain verification.',
    example: '550e8400-e29b-41d4-a716-446655440000',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  requestedCategoryId?: string;

  @ApiPropertyOptional({
    description:
      'Additional categories that go with `requestedCategoryId`; same rules as in the profile ' +
      'edit. Ignored without `requestedCategoryId`.',
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  requestedAdditionalCategoryIds?: string[];
}

export class SubmitVerificationResponseDto {
  @ApiProperty({
    description: 'ID of the created verification',
    example: '550e8400-e29b-41d4-a716-446655440000',
  })
  verificationId!: string;

  @ApiProperty({
    description: 'Status of the verification',
    example: 'PENDING',
  })
  status!: string;

  @ApiProperty({
    description: 'Main category applied when the verification is approved, if one was requested',
    type: String,
    nullable: true,
  })
  requestedCategoryId!: string | null;

  @ApiProperty({
    description: 'Additional categories applied together with `requestedCategoryId`',
    type: [String],
  })
  requestedAdditionalCategoryIds!: string[];

  @ApiProperty({
    description: 'Message confirming the submission',
    example: 'Verification has been submitted successfully',
  })
  message!: string;
}
