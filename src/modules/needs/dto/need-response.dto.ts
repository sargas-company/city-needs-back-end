import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  BusinessNeedResponseType,
  NeedOutcomeStatus,
  NeedStatus,
  NeedUrgency,
} from '@prisma/client';

import { NEED_OUT_OF_REACH_MESSAGE, NeedUnavailableReason } from '../need-availability';

/**
 * Whether the business looking at this need can still act on it, re-checked on read.
 *
 * `reason` is the precise cause; `message` is the line to show, and it deliberately names
 * both expiry and service area together for the two reasons that share it — see
 * `NEED_OUT_OF_REACH_MESSAGE`. Render `message`, branch on `reason`.
 */
export class NeedAvailabilityDto {
  @ApiProperty({ example: false })
  isAvailable!: boolean;

  @ApiPropertyOptional({
    enum: NeedUnavailableReason,
    nullable: true,
    example: NeedUnavailableReason.OUT_OF_SERVICE_AREA,
    description: 'Null while the need is still available.',
  })
  reason!: NeedUnavailableReason | null;

  @ApiPropertyOptional({
    nullable: true,
    example: NEED_OUT_OF_REACH_MESSAGE,
    description: 'Ready-to-render explanation. Null while the need is still available.',
  })
  message!: string | null;
}

export class NeedFeedbackResponseDto {
  @ApiProperty({ example: 'b1c2d3e4-f5a6-7890-abcd-ef1234567890' })
  id!: string;

  @ApiProperty({ example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890' })
  needId!: string;

  @ApiProperty({ example: 'f7b9c7a2-8b1e-4e7c-9a92-1c8f9d4a1b23' })
  userId!: string;

  @ApiProperty({ example: true })
  wasContacted!: boolean;

  @ApiProperty({ example: true })
  hiredBusiness!: boolean;

  @ApiPropertyOptional({ nullable: true, example: 'd1e2f3a4-b5c6-7890-abcd-ef1234567890' })
  hiredBusinessId!: string | null;

  @ApiProperty({ example: false })
  stillNeedHelp!: boolean;

  @ApiPropertyOptional({ nullable: true, example: 'Great service' })
  comments!: string | null;

  @ApiProperty({ enum: NeedOutcomeStatus, example: NeedOutcomeStatus.SOLVED })
  outcomeStatus!: NeedOutcomeStatus;

  @ApiProperty({ example: '2026-04-04T10:00:00.000Z' })
  createdAt!: string;
}

export class NeedBusinessResponseDto {
  @ApiProperty({ example: 'b1c2d3e4-f5a6-7890-abcd-ef1234567890' })
  id!: string;

  @ApiProperty({ example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890' })
  businessId!: string;

  @ApiPropertyOptional({ example: 'Test business' })
  businessName?: string;

  @ApiProperty({ enum: BusinessNeedResponseType, example: BusinessNeedResponseType.CONTACTED_USER })
  response!: BusinessNeedResponseType;

  @ApiPropertyOptional({ nullable: true, example: 'Spoke on phone' })
  note?: string | null;

  @ApiProperty({ example: '2026-04-04T10:00:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: '2026-04-04T10:00:00.000Z' })
  updatedAt!: string;
}

export class NeedCategoryDto {
  @ApiProperty({ example: 'c1d2e3f4-a5b6-7890-abcd-123456789abc' })
  id!: string;

  @ApiProperty({ example: 'Plumbing' })
  title!: string;

  @ApiProperty({ example: 'plumbing' })
  slug!: string;

  @ApiPropertyOptional({ nullable: true, example: 'Fix pipes and drains' })
  description!: string | null;

  @ApiPropertyOptional({ nullable: true, example: 'https://example.com/icon.png' })
  imageUrl!: string | null;

  @ApiPropertyOptional({ nullable: true, example: '#FF5733' })
  bgColor!: string | null;

  @ApiProperty({ example: false })
  requiresVerification!: boolean;

  @ApiPropertyOptional({ nullable: true, example: 24 })
  gracePeriodHours!: number | null;
}

/** The business whose offer the author accepted — the one a review of this need goes to. */
export class NeedAcceptedBusinessDto {
  @ApiProperty({ example: 'd1e2f3a4-b5c6-7890-abcd-ef1234567890' })
  id!: string;

  @ApiProperty({ example: 'Quick Fix Plumbing' })
  name!: string;

  @ApiPropertyOptional({ nullable: true, example: 'https://example.com/logo.png' })
  logoUrl!: string | null;
}

export class NeedCursorMetaDto {
  @ApiProperty({
    nullable: true,
    example: 'eyJpZCI6ImExYjJjM2Q0IiwiY3JlYXRlZEF0IjoiMjAyNi0wNC0wMlQxMDowMDowMC4wMDBaIn0=',
  })
  nextCursor!: string | null;

  @ApiProperty({ example: true })
  hasNextPage!: boolean;
}

export class NeedResponseDto {
  @ApiProperty({ example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890' })
  id!: string;

  @ApiProperty({ example: 'f7b9c7a2-8b1e-4e7c-9a92-1c8f9d4a1b23' })
  userId!: string;

  @ApiProperty({ example: 'c1d2e3f4-a5b6-7890-abcd-123456789abc' })
  categoryId!: string;

  @ApiProperty({ type: NeedCategoryDto })
  category!: NeedCategoryDto;

  @ApiProperty({ example: 'I need a plumber to fix a leaking pipe under my kitchen sink.' })
  description!: string;

  @ApiPropertyOptional({ nullable: true, example: 15000, description: 'Price in cents' })
  price!: number | null;

  @ApiPropertyOptional({ enum: NeedUrgency, nullable: true, example: NeedUrgency.MEDIUM })
  urgency!: NeedUrgency | null;

  @ApiProperty({ example: 51.5074 })
  lat!: number;

  @ApiProperty({ example: -0.1278 })
  lng!: number;

  @ApiProperty({ enum: NeedStatus, example: NeedStatus.OPEN })
  status!: NeedStatus;

  @ApiPropertyOptional({ nullable: true, example: null })
  selectedOfferId!: string | null;

  @ApiProperty({ example: 3, description: 'Number of active offers for this need' })
  offersCount!: number;

  @ApiProperty({ example: false })
  hasMyOffer!: boolean;

  @ApiPropertyOptional({ nullable: true, example: null })
  myOfferId!: string | null;

  @ApiPropertyOptional({
    type: NeedAvailabilityDto,
    nullable: true,
    description:
      'Only present for a business viewing someone else\u2019s need. Null for the need\u2019s own ' +
      'owner and for a business owner with no business \u2014 "not applicable", not "unavailable".',
  })
  availability!: NeedAvailabilityDto | null;

  @ApiPropertyOptional({
    enum: BusinessNeedResponseType,
    nullable: true,
    example: null,
    description: 'The response recorded by this business for this need',
  })
  myResponse?: BusinessNeedResponseType | null;

  @ApiPropertyOptional({ type: NeedFeedbackResponseDto, nullable: true })
  feedback!: NeedFeedbackResponseDto | null;

  @ApiProperty({ enum: NeedOutcomeStatus, example: NeedOutcomeStatus.PENDING })
  outcomeStatus!: NeedOutcomeStatus;

  @ApiProperty({
    example: false,
    description: 'True if 24h+ elapsed and feedback not yet submitted',
  })
  isFeedbackPending!: boolean;

  @ApiPropertyOptional({
    type: NeedAcceptedBusinessDto,
    nullable: true,
    description: 'The business whose offer was accepted. Null while no offer is accepted.',
  })
  acceptedBusiness!: NeedAcceptedBusinessDto | null;

  @ApiProperty({ example: false, description: 'True once the author has reviewed this need' })
  hasReview!: boolean;

  @ApiProperty({
    example: true,
    description:
      'True when the viewer may review this need now: they are its author, it is COMPLETED, ' +
      'an offer was accepted and no review exists yet. Drives the review CTA and the ' +
      '"Review pending" badge.',
  })
  canReview!: boolean;

  @ApiProperty({ example: '2026-04-03T10:00:00.000Z' })
  expiresAt!: string;

  @ApiProperty({ example: '2026-04-02T10:00:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: '2026-04-02T10:00:00.000Z' })
  updatedAt!: string;

  @ApiPropertyOptional({ type: [NeedBusinessResponseDto] })
  businessResponses?: NeedBusinessResponseDto[];
}

/** Shared by every endpoint that only moves a need to a new status: cancel, complete. */
export class NeedStatusChangeResponseDto {
  @ApiProperty({ example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890' })
  id!: string;

  @ApiProperty({ enum: NeedStatus, example: NeedStatus.CANCELLED })
  status!: NeedStatus;

  @ApiProperty({ example: '2026-04-06T10:00:00.000Z' })
  updatedAt!: string;
}

export class NeedReviewDismissResponseDto {
  @ApiProperty({ example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890' })
  id!: string;

  @ApiProperty({ example: '2026-04-06T10:00:00.000Z' })
  reviewDismissedAt!: string;
}

export class NearbyNeedUserAvatarDto {
  @ApiProperty({ example: 'f1e2d3c4-b5a6-7890-abcd-ef1234567890' })
  id!: string;

  @ApiProperty({ example: 'https://example.com/avatar.png' })
  url!: string;
}

export class NearbyNeedUserDto {
  @ApiProperty({ example: 'f7b9c7a2-8b1e-4e7c-9a92-1c8f9d4a1b23' })
  id!: string;

  @ApiPropertyOptional({ nullable: true, example: 'john_doe' })
  username!: string | null;

  @ApiPropertyOptional({ nullable: true, type: NearbyNeedUserAvatarDto })
  avatar!: NearbyNeedUserAvatarDto | null;
}

export class NearbyNeedDto {
  @ApiProperty({ example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890' })
  id!: string;

  @ApiProperty({ example: 'I need a plumber to fix a leaking pipe under my kitchen sink.' })
  description!: string;

  @ApiPropertyOptional({ nullable: true, example: 15000, description: 'Price in cents' })
  price!: number | null;

  @ApiPropertyOptional({ enum: NeedUrgency, nullable: true, example: NeedUrgency.MEDIUM })
  urgency!: NeedUrgency | null;

  @ApiProperty({ example: 51.5074 })
  lat!: number;

  @ApiProperty({ example: -0.1278 })
  lng!: number;

  @ApiProperty({ example: '2026-04-02T10:00:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: 1.2, description: 'Distance in km' })
  distance!: number;

  @ApiProperty({ example: 3, description: 'Number of active offers for this need' })
  offersCount!: number;

  @ApiProperty({ example: false })
  hasMyOffer!: boolean;

  @ApiPropertyOptional({ nullable: true, example: null })
  myOfferId!: string | null;

  @ApiPropertyOptional({
    enum: BusinessNeedResponseType,
    nullable: true,
    example: null,
    description: 'The response recorded by this business for this need',
  })
  myResponse?: BusinessNeedResponseType | null;

  @ApiProperty({ type: NeedCategoryDto })
  category!: NeedCategoryDto;

  @ApiProperty({ type: NearbyNeedUserDto })
  user!: NearbyNeedUserDto;
}

export class NearbyNeedListResponseDto {
  @ApiProperty({ type: [NearbyNeedDto] })
  data!: NearbyNeedDto[];

  @ApiProperty({ type: NeedCursorMetaDto })
  meta!: NeedCursorMetaDto;
}

export class NeedListResponseDto {
  @ApiProperty({ type: [NeedResponseDto] })
  data!: NeedResponseDto[];

  @ApiProperty({ type: NeedCursorMetaDto })
  meta!: NeedCursorMetaDto;
}
