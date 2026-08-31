import { ApiPropertyOptional } from '@nestjs/swagger';
import { NeedStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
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
    description:
      'Filter by need status. Accepts a comma-separated list of statuses or a single value.',
    enum: NeedStatus,
    isArray: true,
    example: 'OPEN,MATCHED,BUSINESS_RESPONDED',
  })
  @IsOptional()
  @Transform(({ value }) => {
    const raw: unknown = value;
    const parts = typeof raw === 'string' ? raw.split(',') : raw;
    // Anything that is not a list is handed to @IsEnum untouched, so it fails validation.
    if (!Array.isArray(parts)) {
      return raw;
    }
    // Tolerate spaces after commas and a trailing comma; an all-empty list means "no filter".
    const statuses = parts
      .map((part: unknown) => (typeof part === 'string' ? part.trim() : part))
      .filter((part) => part !== '');
    return statuses.length > 0 ? statuses : undefined;
  })
  @IsEnum(NeedStatus, { each: true })
  status?: NeedStatus[];
}
