import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { NeedStatus, OfferStatus } from '@prisma/client';

export class OfferNeedDto {
  @ApiProperty() id!: string;
  @ApiProperty() description!: string;
  @ApiPropertyOptional({ nullable: true }) categoryId!: string | null;
  @ApiProperty({ enum: NeedStatus }) status!: NeedStatus;
}

export class OfferWithNeedDto {
  @ApiProperty() id!: string;
  @ApiProperty({ description: 'Price in cents' }) price!: number;
  @ApiPropertyOptional({ nullable: true }) message!: string | null;
  @ApiProperty({ enum: OfferStatus }) status!: OfferStatus;
  @ApiProperty() createdAt!: string;
  @ApiProperty({ type: OfferNeedDto }) need!: OfferNeedDto;
}

export class OfferWithNeedListDto {
  @ApiProperty({ type: [OfferWithNeedDto] }) data!: OfferWithNeedDto[];
  @ApiProperty() meta!: { nextCursor: string | null; hasNextPage: boolean };
}
