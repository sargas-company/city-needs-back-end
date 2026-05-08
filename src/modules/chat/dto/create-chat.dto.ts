import { IsOptional, IsUUID } from 'class-validator';

export class CreateChatDto {
  @IsOptional()
  @IsUUID()
  businessId?: string;

  @IsOptional()
  @IsUUID()
  targetUserId?: string;
}
