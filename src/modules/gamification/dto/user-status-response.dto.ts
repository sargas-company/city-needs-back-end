import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class UserStatusResponseDto {
  @ApiProperty({ example: 12 })
  totalPoints!: number;

  @ApiProperty({ example: 3 })
  currentLevel!: number;

  @ApiPropertyOptional({
    example: 20,
    nullable: true,
    description: 'Points threshold for the next level. Null if already at max level.',
  })
  nextLevelAt!: number | null;

  @ApiPropertyOptional({
    example: 8,
    nullable: true,
    description: 'Points needed to reach the next level. Null if already at max level.',
  })
  pointsToNextLevel!: number | null;

  @ApiProperty({ example: 5, description: 'Number of bookings with COMPLETED status' })
  completedBookingsCount!: number;

  @ApiProperty({ example: 3, description: 'Number of reviews created by the user' })
  reviewsCount!: number;
}
