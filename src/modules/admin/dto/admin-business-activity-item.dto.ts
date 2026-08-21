import { ApiProperty } from '@nestjs/swagger';
import { BillingSubscriptionStatus, LaunchProgramStatus } from '@prisma/client';

export class AdminBusinessActivityCategoryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  title!: string;
}

export class AdminBusinessActivitySubscriptionDto {
  @ApiProperty({
    enum: BillingSubscriptionStatus,
    nullable: true,
    description: 'Status of the latest Stripe subscription, null if the business never had one',
  })
  billing!: BillingSubscriptionStatus | null;

  @ApiProperty({ enum: LaunchProgramStatus })
  launchProgram!: LaunchProgramStatus;

  @ApiProperty({
    description:
      'True only while a PAST_DUE subscription is still inside the billing grace period, i.e. the business keeps PAID access despite the failed payment',
  })
  isInGracePeriod!: boolean;
}

export class AdminBusinessActivityItemDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ nullable: true })
  city!: string | null;

  @ApiProperty({ type: AdminBusinessActivityCategoryDto })
  category!: AdminBusinessActivityCategoryDto;

  @ApiProperty({
    nullable: true,
    description: 'Last time the owner hit GET /auth/me, null if never since tracking started',
  })
  lastActiveAt!: string | null;

  @ApiProperty({ description: 'Profile completion, 0..100', minimum: 0, maximum: 100 })
  profileCompletion!: number;

  @ApiProperty({
    description:
      'Needs matching the business category that fell inside its radius since it registered, ' +
      'open or not — the same match the marketplace runs, counted cumulatively',
  })
  needsReceived!: number;

  @ApiProperty({ description: 'Distinct needs the business opened' })
  needsOpened!: number;

  @ApiProperty({ description: 'Offers the business submitted' })
  offersSubmitted!: number;

  @ApiProperty({ description: 'Chats in which the owner sent at least one message' })
  contactsInitiated!: number;

  @ApiProperty({ description: 'Bookings received' })
  bookings!: number;

  @ApiProperty({ description: 'Active reels' })
  reels!: number;

  @ApiProperty({ type: AdminBusinessActivitySubscriptionDto })
  subscription!: AdminBusinessActivitySubscriptionDto;
}
