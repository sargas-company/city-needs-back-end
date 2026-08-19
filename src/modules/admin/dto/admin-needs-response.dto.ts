import { ApiProperty } from '@nestjs/swagger';

import { AdminNeedListItemDto } from './admin-need-list-item.dto';

export class AdminNeedsMetaDto {
  @ApiProperty({ nullable: true })
  nextCursor!: string | null;

  @ApiProperty()
  hasNextPage!: boolean;
}

export class AdminNeedsResponseDto {
  @ApiProperty({ type: [AdminNeedListItemDto] })
  items!: AdminNeedListItemDto[];

  @ApiProperty()
  meta!: AdminNeedsMetaDto;
}
