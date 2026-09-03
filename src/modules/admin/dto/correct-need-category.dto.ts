import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class CorrectNeedCategoryDto {
  @ApiProperty({ description: 'The ID of the category to reassign the need to' })
  @IsUUID()
  categoryId!: string;
}
