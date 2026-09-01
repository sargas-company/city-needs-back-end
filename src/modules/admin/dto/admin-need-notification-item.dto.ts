import { ApiProperty } from '@nestjs/swagger';
import { NeedNotificationFailure, NeedNotificationStatus } from '@prisma/client';

export class AdminNeedNotificationItemDto {
  @ApiProperty()
  businessId!: string;

  @ApiProperty()
  businessName!: string;

  @ApiProperty({ enum: NeedNotificationStatus })
  status!: NeedNotificationStatus;

  @ApiProperty({
    enum: NeedNotificationFailure,
    nullable: true,
    description: 'Set only when `status` is `FAILED`.',
  })
  failureReason!: NeedNotificationFailure | null;

  @ApiProperty({
    nullable: true,
    description: 'Raw APNS reason / FCM error code behind `failureReason`.',
  })
  failureDetail!: string | null;

  @ApiProperty()
  attemptedAt!: string;

  @ApiProperty({ nullable: true })
  sentAt!: string | null;

  @ApiProperty({ nullable: true })
  deliveredAt!: string | null;

  @ApiProperty({ nullable: true })
  openedAt!: string | null;
}
