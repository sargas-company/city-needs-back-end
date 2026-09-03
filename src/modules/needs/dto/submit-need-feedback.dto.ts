import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class SubmitNeedFeedbackDto {
  @ApiProperty({
    description: 'Whether the user was contacted by any business',
    example: true,
  })
  @IsBoolean()
  wasContacted!: boolean;

  @ApiProperty({
    description: 'Whether the user hired a business for this need',
    example: true,
  })
  @IsBoolean()
  hiredBusiness!: boolean;

  @ApiPropertyOptional({
    description: 'Optional ID of the business hired (if any)',
    example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
  })
  @IsOptional()
  @IsUUID()
  hiredBusinessId?: string;

  @ApiProperty({
    description: 'Whether the user still needs help with this request',
    example: false,
  })
  @IsBoolean()
  stillNeedHelp!: boolean;

  @ApiPropertyOptional({
    description: 'Optional additional feedback or comments',
    maxLength: 1000,
    example: 'Great experience, the plumber arrived promptly and fixed the leak.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  comments?: string;
}
