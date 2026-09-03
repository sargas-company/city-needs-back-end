// src/modules/booking/dto/propose-time.dto.ts
import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches } from 'class-validator';

export class ProposeTimeDto {
  @ApiProperty({
    description:
      'Proposed booking start datetime in BUSINESS LOCAL TIME (YYYY-MM-DDTHH:mm). ' +
      'The service composition is not changed, so the duration is taken from the booking itself.',
    example: '2026-01-14T22:40',
  })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, {
    message: 'startAt must be in format YYYY-MM-DDTHH:mm',
  })
  startAt!: string;
}
