import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BusinessNeedResponseType } from '@prisma/client';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';

export class RecordBusinessNeedResponseDto {
  @ApiProperty({
    description: 'Outcome/response selected by business after receiving the need',
    enum: BusinessNeedResponseType,
    example: BusinessNeedResponseType.INTERESTED,
  })
  @IsEnum(BusinessNeedResponseType)
  response!: BusinessNeedResponseType;

  @ApiPropertyOptional({
    description: 'Optional note or memo recorded with the response',
    maxLength: 500,
    example: 'Spoke with client on phone, waiting for site measurement.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
