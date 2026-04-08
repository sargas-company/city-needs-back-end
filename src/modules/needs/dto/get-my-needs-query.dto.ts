import { ApiPropertyOptional } from '@nestjs/swagger';
import { NeedStatus } from '@prisma/client';
import { IsEnum, IsOptional, IsString } from 'class-validator';
import { CursorPaginationQueryDto } from 'src/common/dto/cursor-pagination.dto';

export class GetMyNeedsQueryDto extends CursorPaginationQueryDto {
  /**
   * Opaque base64-encoded cursor: btoa(JSON.stringify({ id, createdAt }))
   * Obtained from meta.nextCursor of the previous response.
   */
  @ApiPropertyOptional({
    description: 'Opaque pagination cursor from meta.nextCursor',
    example: 'eyJpZCI6ImExYjJjM2Q0IiwiY3JlYXRlZEF0IjoiMjAyNi0wNC0wMlQxMDowMDowMC4wMDBaIn0=',
  })
  @IsOptional()
  @IsString()
  declare cursor?: string;

  @ApiPropertyOptional({
    description: 'Filter by need status',
    enum: NeedStatus,
    example: NeedStatus.OPEN,
  })
  @IsOptional()
  @IsEnum(NeedStatus)
  status?: NeedStatus;
}
