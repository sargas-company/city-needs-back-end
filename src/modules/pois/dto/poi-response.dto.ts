import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PoiType } from '@prisma/client';

export class PoiListItemDto {
  @ApiProperty({ description: 'Unique identifier' })
  declare id: string;

  @ApiProperty({ description: 'Name of the POI' })
  declare name: string;

  @ApiProperty({ description: 'City where POI is located' })
  declare city: string;

  @ApiProperty({ description: 'Latitude coordinate' })
  declare lat: number;

  @ApiProperty({ description: 'Longitude coordinate' })
  declare lon: number;

  @ApiProperty({ enum: PoiType, description: 'Normalized POI type' })
  declare type: PoiType;

  @ApiPropertyOptional({ description: 'More specific subtype if available' })
  declare subtype: string | null;

  @ApiPropertyOptional({ description: 'Description of the POI' })
  declare description: string | null;

  @ApiPropertyOptional({ description: 'Street address' })
  declare address: string | null;

  @ApiPropertyOptional({ description: 'Website URL' })
  declare website: string | null;

  @ApiPropertyOptional({ description: 'Preview image URL' })
  declare imageUrl: string | null;
}

export class PoiDetailDto extends PoiListItemDto {
  @ApiProperty({ description: 'Province/state' })
  declare province: string;

  @ApiProperty({ description: 'Country' })
  declare country: string;

  @ApiPropertyOptional({ description: 'Postal code' })
  declare postalCode: string | null;

  @ApiPropertyOptional({ description: 'District/neighborhood' })
  declare district: string | null;

  @ApiPropertyOptional({ description: 'Phone number' })
  declare phone: string | null;

  @ApiProperty({ description: 'Original categories from data source', type: [String] })
  declare categoriesRaw: string[];

  @ApiProperty({ description: 'Creation timestamp' })
  declare createdAt: Date;

  @ApiProperty({ description: 'Last update timestamp' })
  declare updatedAt: Date;
}

export class PoisListResponseDto {
  @ApiProperty({ type: [PoiListItemDto] })
  declare data: PoiListItemDto[];

  @ApiProperty({ description: 'Total count of matching POIs' })
  declare total: number;

  @ApiProperty({ description: 'Current offset' })
  declare offset: number;

  @ApiProperty({ description: 'Current limit' })
  declare limit: number;
}
