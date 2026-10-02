import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { NeedStatus, NeedUrgency, OfferStatus } from '@prisma/client';

export class OfferNeedCategoryDto {
  @ApiProperty() id!: string;
  @ApiProperty() title!: string;
}

export class OfferNeedDto {
  @ApiProperty() id!: string;
  @ApiProperty() description!: string;
  @ApiPropertyOptional({ nullable: true }) categoryId!: string | null;
  @ApiPropertyOptional({ nullable: true, type: OfferNeedCategoryDto })
  category!: OfferNeedCategoryDto | null;
  @ApiPropertyOptional({ nullable: true, description: 'Price in cents' }) price!: number | null;
  @ApiPropertyOptional({ nullable: true, enum: NeedUrgency }) urgency!: NeedUrgency | null;
  @ApiProperty({ enum: NeedStatus }) status!: NeedStatus;
}

export class OfferWithNeedDto {
  @ApiProperty() id!: string;
  @ApiProperty({ description: 'Price in cents' }) price!: number;
  @ApiPropertyOptional({ nullable: true }) message!: string | null;
  @ApiPropertyOptional({
    nullable: true,
    description: 'What is included/excluded, conditions, extra charges',
  })
  details!: string | null;
  @ApiProperty({ enum: OfferStatus }) status!: OfferStatus;
  @ApiProperty() createdAt!: string;
  @ApiProperty({ type: OfferNeedDto }) need!: OfferNeedDto;
}

export class OfferWithNeedListDto {
  @ApiProperty({ type: [OfferWithNeedDto] }) data!: OfferWithNeedDto[];
  @ApiProperty() meta!: { nextCursor: string | null; hasNextPage: boolean };
}
