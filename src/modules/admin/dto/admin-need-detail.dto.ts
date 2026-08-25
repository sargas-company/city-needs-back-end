import { ApiProperty } from '@nestjs/swagger';

import { AdminNeedListItemDto } from './admin-need-list-item.dto';

export class AdminNeedDetailDto extends AdminNeedListItemDto {
  @ApiProperty()
  updatedAt!: string;

  @ApiProperty({ description: 'Number of offers submitted for this need' })
  offersCount!: number;
}
