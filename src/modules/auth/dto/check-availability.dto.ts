// src/modules/auth/dto/check-availability.dto.ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsOptional, IsString, Matches } from 'class-validator';

/**
 * Pre-flight check performed by the client BEFORE creating the Firebase account.
 * Validation rules must stay in sync with AuthSyncRequestDto, otherwise a value that
 * passes here can still fail on /auth/sync and leave an orphaned Firebase user.
 */
export class CheckAvailabilityDto {
  @ApiPropertyOptional({
    description: 'Email to check for availability',
    example: 'user@example.com',
  })
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiPropertyOptional({
    description: 'Phone number in digits only, without spaces. Example: 14375556666',
    example: '14375556666',
  })
  @IsOptional()
  @IsString()
  @Matches(/^\d{10,15}$/, {
    message: 'phone must contain 10-15 digits (digits only, no spaces or symbols)',
  })
  phone?: string;
}

export class CheckAvailabilityResultDto {
  @ApiProperty({
    example: true,
    description: 'False if the email is taken in our database or already exists in Firebase',
  })
  emailAvailable!: boolean;

  @ApiProperty({
    example: true,
    description: 'False if the phone number already belongs to another user',
  })
  phoneAvailable!: boolean;
}
