import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString } from 'class-validator';

export class GoogleBusinessDetailsDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  placeId!: string;
}
