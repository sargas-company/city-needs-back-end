import { ApiPropertyOptional } from '@nestjs/swagger';
import { OfferStatus } from '@prisma/client';
import { IsEnum, IsOptional, IsString } from 'class-validator';
import { CursorPaginationQueryDto } from 'src/common/dto/cursor-pagination.dto';

export class GetOffersByNeedQueryDto extends CursorPaginationQueryDto {
  @ApiPropertyOptional({
    description: 'Opaque pagination cursor from meta.nextCursor',
    example: 'eyJpZCI6ImIxYzJkM2U0IiwiY3JlYXRlZEF0IjoiMjAyNi0wNC0wM1QxMDowMDowMC4wMDBaIn0=',
  })
  @IsOptional()
  @IsString()
  declare cursor?: string;

  @ApiPropertyOptional({ enum: OfferStatus, example: OfferStatus.ACTIVE })
  @IsOptional()
  @IsEnum(OfferStatus)
  status?: OfferStatus;
}
