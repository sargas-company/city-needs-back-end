import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';

export class SetDevicePushEnabledDto {
  @ApiProperty({
    example: false,
    description: 'Whether this device should receive push notifications',
  })
  @IsBoolean()
  enabled!: boolean;
}
