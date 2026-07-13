// src/modules/google-places/dto/google-places.dto.ts

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class OpeningHoursPointDto {
  @ApiProperty()
  day!: number;

  @ApiProperty()
  time!: string;
}

export class OpeningHoursPeriodDto {
  @ApiProperty({ type: OpeningHoursPointDto })
  open!: OpeningHoursPointDto;

  @ApiPropertyOptional({ type: OpeningHoursPointDto })
  close?: OpeningHoursPointDto;
}

export class OpeningHoursDto {
  @ApiProperty()
  open_now!: boolean;

  @ApiProperty({ type: [OpeningHoursPeriodDto] })
  periods!: OpeningHoursPeriodDto[];

  @ApiProperty({ type: [String] })
  weekday_text!: string[];
}

export class GooglePlacesDto {
  @ApiProperty()
  code!: number;

  @ApiProperty({ example: 'ChIJN1t_tDeuEmsRUsoyG83frY4' })
  place_id!: string;

  @ApiProperty({ example: 'Some business' })
  name!: string;

  @ApiPropertyOptional()
  icon?: string;

  @ApiPropertyOptional()
  formatted_phone_number?: string;

  @ApiPropertyOptional()
  international_phone_number?: string;

  @ApiPropertyOptional()
  website?: string;

  @ApiPropertyOptional()
  url?: string;

  @ApiPropertyOptional({ type: OpeningHoursDto })
  opening_hours?: OpeningHoursDto;
}
