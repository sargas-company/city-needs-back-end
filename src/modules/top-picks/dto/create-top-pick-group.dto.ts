import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsInt,
  IsString,
  IsUUID,
  Min,
  ValidateNested,
} from 'class-validator';

export class TopPickItemDto {
  @ApiProperty({
    description: 'Business ID',
    example: 'cbbe512e-9f37-43ec-91ec-382581053e6d',
    format: 'uuid',
  })
  @IsUUID('4')
  businessId!: string;

  @ApiProperty({
    description: 'Display position (1-based)',
    example: 1,
  })
  @IsInt()
  @Min(1)
  position!: number;
}

export class CreateTopPickGroupDto {
  @ApiProperty({
    description: 'City code from config',
    example: 'saskatoon',
  })
  @IsString()
  cityCode!: string;

  @ApiProperty({
    description: 'Start of the active period (ISO 8601)',
    example: '2026-04-01T00:00:00.000Z',
  })
  @IsDateString()
  startAt!: Date;

  @ApiProperty({
    description: 'End of the active period (ISO 8601)',
    example: '2026-04-30T23:59:59.000Z',
  })
  @IsDateString()
  endAt!: Date;

  @ApiProperty({
    description: 'Businesses in this Top Picks group (1–10)',
    type: [TopPickItemDto],
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => TopPickItemDto)
  items!: TopPickItemDto[];
}
