import { ApiProperty } from '@nestjs/swagger';

import { AdminNeedNotificationItemDto } from './admin-need-notification-item.dto';

export class AdminNeedNotificationsMetaDto {
  @ApiProperty({ nullable: true })
  nextCursor!: string | null;

  @ApiProperty()
  hasNextPage!: boolean;
}

export class AdminNeedNotificationsResponseDto {
  @ApiProperty({
    type: [AdminNeedNotificationItemDto],
    description: 'One page of recipients, failed ones first.',
  })
  items!: AdminNeedNotificationItemDto[];

  @ApiProperty()
  meta!: AdminNeedNotificationsMetaDto;
}
