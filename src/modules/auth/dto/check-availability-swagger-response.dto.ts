// src/modules/auth/dto/check-availability-swagger-response.dto.ts
import { ApiProperty } from '@nestjs/swagger';

import { CheckAvailabilityResultDto } from './check-availability.dto';

export class CheckAvailabilitySwaggerResponseDto {
  @ApiProperty({ example: 200 })
  code!: number;

  @ApiProperty({ type: () => CheckAvailabilityResultDto })
  data!: CheckAvailabilityResultDto;

  @ApiProperty({ example: 'Availability checked', required: false })
  message?: string;
}
