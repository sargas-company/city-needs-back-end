import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export const REVIEW_SOURCES = ['BOOKING', 'NEED'] as const;
export type ReviewSource = (typeof REVIEW_SOURCES)[number];

export class ReviewListItemDto {
  @ApiProperty({ example: 'review-uuid' })
  id!: string;

  @ApiProperty({ example: 5 })
  rating!: number;

  @ApiPropertyOptional({ example: 'Great service!' })
  comment?: string | null;

  @ApiProperty({ example: '2026-01-14T10:00:00.000Z' })
  createdAt!: string;

  @ApiPropertyOptional({ example: 'John D.' })
  authorName?: string | null;

  @ApiPropertyOptional({ example: 'https://cdn.example.com/avatar.jpg' })
  authorAvatar?: string | null;

  @ApiProperty({ enum: REVIEW_SOURCES, example: 'BOOKING' })
  source!: ReviewSource;
}
