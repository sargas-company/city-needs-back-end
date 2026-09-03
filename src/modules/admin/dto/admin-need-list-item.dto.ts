import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { NeedNoMatchReason, NeedOutcomeStatus, NeedStatus, NeedUrgency } from '@prisma/client';

export class AdminNeedCategoryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  title!: string;
}

export class AdminNeedUserAddressDto {
  @ApiProperty()
  city!: string;
}

export class AdminNeedUserDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ nullable: true })
  username!: string | null;

  @ApiProperty({ nullable: true })
  email!: string | null;

  @ApiProperty({ nullable: true })
  phone!: string | null;

  @ApiProperty({ type: AdminNeedUserAddressDto, nullable: true })
  address!: AdminNeedUserAddressDto | null;
}

export class AdminNeedFeedbackDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  wasContacted!: boolean;

  @ApiProperty()
  hiredBusiness!: boolean;

  @ApiPropertyOptional({ nullable: true })
  hiredBusinessId!: string | null;

  @ApiPropertyOptional({ nullable: true })
  hiredBusinessName!: string | null;

  @ApiProperty()
  stillNeedHelp!: boolean;

  @ApiPropertyOptional({ nullable: true })
  comments!: string | null;

  @ApiProperty({ enum: NeedOutcomeStatus })
  outcomeStatus!: NeedOutcomeStatus;

  @ApiProperty()
  createdAt!: string;
}

export class AdminNeedListItemDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty({ enum: NeedStatus })
  status!: NeedStatus;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty({ nullable: true })
  price!: number | null;

  @ApiProperty({ enum: NeedUrgency, nullable: true })
  urgency!: NeedUrgency | null;

  @ApiProperty()
  lat!: number;

  @ApiProperty()
  lng!: number;

  @ApiProperty()
  expiresAt!: string;

  @ApiProperty({
    nullable: true,
    description:
      'Businesses matched at creation time. `null` for needs created before matching was recorded.',
  })
  matchedBusinessCount!: number | null;

  @ApiProperty({
    enum: NeedNoMatchReason,
    nullable: true,
    description: 'Why nothing matched. `null` when the need matched or matching has not run.',
  })
  noMatchReason!: NeedNoMatchReason | null;

  @ApiProperty({
    nullable: true,
    description: 'Search radius, in km, used by the matching pass.',
  })
  matchRadiusKm!: number | null;

  @ApiProperty({
    nullable: true,
    description: 'When the matching pass ran. `null` if it has not run.',
  })
  matchedAt!: string | null;

  @ApiProperty({ enum: NeedOutcomeStatus })
  outcomeStatus!: NeedOutcomeStatus;

  @ApiPropertyOptional({ type: AdminNeedFeedbackDto, nullable: true })
  feedback!: AdminNeedFeedbackDto | null;

  @ApiProperty({ type: AdminNeedCategoryDto })
  category!: AdminNeedCategoryDto;

  @ApiProperty({ type: AdminNeedUserDto })
  user!: AdminNeedUserDto;
}
