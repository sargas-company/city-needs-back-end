import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { NeedStatus, OfferStatus } from '@prisma/client';

export class OfferResponseDto {
  @ApiProperty({ example: 'b1c2d3e4-f5a6-7890-abcd-ef1234567890' })
  id!: string;

  @ApiProperty({ example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890' })
  needId!: string;

  @ApiProperty({ example: 'c1d2e3f4-a5b6-7890-abcd-123456789abc' })
  businessId!: string;

  @ApiProperty({ example: 15000, description: 'Price in cents' })
  price!: number;

  @ApiPropertyOptional({
    nullable: true,
    example: 'I can come this weekend and fix it within 2 hours.',
  })
  message!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'What is included/excluded, conditions, extra charges',
    example: 'Includes parts and labour. Packing materials are charged separately.',
  })
  details!: string | null;

  @ApiProperty({ enum: OfferStatus, example: OfferStatus.ACTIVE })
  status!: OfferStatus;

  @ApiProperty({ example: '2026-04-03T10:00:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: '2026-04-03T10:00:00.000Z' })
  updatedAt!: string;
}

export class CancelOfferResponseDto {
  @ApiProperty({ example: 'b1c2d3e4-f5a6-7890-abcd-ef1234567890' })
  id!: string;

  @ApiProperty({ enum: OfferStatus, example: OfferStatus.CANCELLED })
  status!: OfferStatus;

  @ApiProperty({ example: '2026-04-06T10:00:00.000Z' })
  updatedAt!: string;
}

export class RejectOfferResponseDto {
  @ApiProperty({ example: 'b1c2d3e4-f5a6-7890-abcd-ef1234567890' })
  id!: string;

  @ApiProperty({ enum: OfferStatus, example: OfferStatus.REJECTED })
  status!: OfferStatus;

  @ApiProperty({ example: '2026-04-06T10:00:00.000Z' })
  updatedAt!: string;
}

export class AcceptOfferResponseDto {
  @ApiProperty({ example: 'b1c2d3e4-f5a6-7890-abcd-ef1234567890' })
  id!: string;

  @ApiProperty({ enum: OfferStatus, example: OfferStatus.ACCEPTED })
  status!: OfferStatus;

  @ApiProperty({ example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890' })
  needId!: string;

  @ApiProperty({ enum: NeedStatus, example: NeedStatus.IN_PROGRESS })
  needStatus!: NeedStatus;
}
