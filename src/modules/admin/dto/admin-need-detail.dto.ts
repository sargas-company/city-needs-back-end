import { ApiProperty } from '@nestjs/swagger';

import { AdminNeedListItemDto } from './admin-need-list-item.dto';
import { AdminNeedNotificationStatsDto } from './admin-need-notification-stats.dto';

export class AdminNeedDetailDto extends AdminNeedListItemDto {
  @ApiProperty()
  updatedAt!: string;

  @ApiProperty({ description: 'Number of offers submitted for this need' })
  offersCount!: number;

  @ApiProperty({
    type: AdminNeedNotificationStatsDto,
    description:
      'How far the push notifications for this need got. Per-recipient detail lives at `GET /admin/needs/:id/notifications`.',
  })
  notificationStats!: AdminNeedNotificationStatsDto;
}
