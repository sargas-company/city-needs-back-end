import { ApiProperty } from '@nestjs/swagger';
import { NeedUrgency } from '@prisma/client';

import { AdminNeedListItemDto } from './admin-need-list-item.dto';

export class AdminNeedDetailDto extends AdminNeedListItemDto {
  @ApiProperty({ nullable: true })
  price!: number | null;

  @ApiProperty({ enum: NeedUrgency, nullable: true })
  urgency!: NeedUrgency | null;

  @ApiProperty()
  lat!: number;

  @ApiProperty()
  lng!: number;

  @ApiProperty({
    nullable: true,
    description: 'When the matching pass ran. `null` if it has not run.',
  })
  matchedAt!: string | null;

  @ApiProperty()
  expiresAt!: string;

  @ApiProperty()
  updatedAt!: string;

  @ApiProperty({ description: 'Number of offers submitted for this need' })
  offersCount!: number;
}
