import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';
import { CursorPaginationQueryDto } from 'src/common/dto/cursor-pagination.dto';

export class GetNearbyNeedsQueryDto extends CursorPaginationQueryDto {
  @ApiPropertyOptional({
    description: 'Opaque pagination cursor from meta.nextCursor',
    example: 'eyJpZCI6ImExYjJjM2Q0IiwiY3JlYXRlZEF0IjoiMjAyNi0wNC0wMlQxMDowMDowMC4wMDBaIn0=',
  })
  @IsOptional()
  @IsString()
  declare cursor?: string;
}
