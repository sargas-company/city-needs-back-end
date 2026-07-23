// src/modules/google-places/dto/external-business.dto.ts

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional } from 'class-validator';

import { LocationDto } from '../../locations/dto/location.dto';

export enum BusinessSource {
  GOOGLE = 'google',
  CN = 'cn',
}

export class ExternalBusinessDto {
  @ApiProperty({
    example: 'Some business',
  })
  name!: string;

  @ApiProperty({
    description: 'Business source',
    enum: Object.values(BusinessSource),
    example: 'google',
  })
  @IsEnum(Object.values(BusinessSource))
  source!: BusinessSource;

  @ApiProperty()
  location!: LocationDto;

  @ApiProperty({
    example: 'ChIJN1t_tDeuEmsRUsoyG83frY4',
  })
  placeId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  address?: string;

  @ApiPropertyOptional()
  @IsOptional()
  icon?: string;

  @ApiPropertyOptional()
  @IsOptional()
  phone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  website?: string;

  @ApiPropertyOptional()
  @IsOptional()
  mapsUrl?: string;

  @ApiPropertyOptional()
  @IsOptional()
  rating?: number;
}
