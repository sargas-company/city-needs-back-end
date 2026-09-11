import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { OfferStatus } from '@prisma/client';

export class OfferBusinessLogoDto {
  @ApiProperty() id!: string;
  @ApiProperty() url!: string;
}

export class OfferBusinessDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiPropertyOptional({ nullable: true, type: Number }) ratingAvg!: number | null;
  @ApiProperty() ratingCount!: number;
  @ApiPropertyOptional({ nullable: true, type: OfferBusinessLogoDto })
  logo!: OfferBusinessLogoDto | null;
}

export class OfferWithBusinessDto {
  @ApiProperty() id!: string;
  @ApiProperty({ description: 'Price in cents' }) price!: number;
  @ApiPropertyOptional({ nullable: true }) message!: string | null;
  @ApiProperty({ enum: OfferStatus }) status!: OfferStatus;
  @ApiProperty() createdAt!: string;

  @ApiPropertyOptional({
    nullable: true,
    type: Number,
    example: 8.4,
    description: 'Distance in km between the need and the business location, null if it has none',
  })
  distanceKm!: number | null;

  @ApiProperty({ type: OfferBusinessDto }) business!: OfferBusinessDto;
}

export class OfferWithBusinessListDto {
  @ApiProperty({ type: [OfferWithBusinessDto] }) data!: OfferWithBusinessDto[];
  @ApiProperty() meta!: { nextCursor: string | null; hasNextPage: boolean };
}
