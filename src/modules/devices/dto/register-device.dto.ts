import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DevicePlatform } from '@prisma/client';
import { IsEnum, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class RegisterDeviceDto {
  @ApiProperty({ example: 'fcm_token_abc123', description: 'FCM device token' })
  @IsString()
  @IsNotEmpty()
  token!: string;

  @ApiProperty({ enum: DevicePlatform, example: 'IOS', description: 'Device platform' })
  @IsEnum(DevicePlatform)
  platform!: DevicePlatform;

  @ApiPropertyOptional({
    example: '5f1d9b4c-3a2e-4c7f-9d61-8b2a0c4e7f13',
    description:
      'Stable client-generated identifier of the physical device. Lets the backend drop the previous row of the same device when its push token rotates. Optional for backwards compatibility with older clients.',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  deviceId?: string;
}
