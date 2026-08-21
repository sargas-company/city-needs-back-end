import { ApiProperty } from '@nestjs/swagger';

import { AdminBusinessActivityItemDto } from './admin-business-activity-item.dto';

export class AdminBusinessActivityMetaDto {
  @ApiProperty({ nullable: true })
  nextCursor!: string | null;

  @ApiProperty()
  hasNextPage!: boolean;
}

export class AdminBusinessActivityResponseDto {
  @ApiProperty({ type: [AdminBusinessActivityItemDto] })
  items!: AdminBusinessActivityItemDto[];

  @ApiProperty()
  meta!: AdminBusinessActivityMetaDto;
}
