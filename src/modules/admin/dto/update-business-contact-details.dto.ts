import { ApiPropertyOptional } from '@nestjs/swagger';
import { ContactMethod } from '@prisma/client';
import { IsEmail, IsEnum, IsOptional, IsString } from 'class-validator';

export class UpdateBusinessContactDetailsDto {
  @ApiPropertyOptional({ description: 'Business phone number' })
  @IsOptional()
  @IsString()
  phone?: string;

  @ApiPropertyOptional({ description: 'Registered mobile/phone number of the owner' })
  @IsOptional()
  @IsString()
  ownerPhone?: string;

  @ApiPropertyOptional({ description: 'Owner or contact person name' })
  @IsOptional()
  @IsString()
  ownerName?: string;

  @ApiPropertyOptional({ description: 'Business email address' })
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiPropertyOptional({
    enum: ContactMethod,
    description: 'Preferred contact method (CALL, SMS, WHATSAPP, EMAIL)',
  })
  @IsOptional()
  @IsEnum(ContactMethod)
  preferredContactMethod?: ContactMethod;
}
