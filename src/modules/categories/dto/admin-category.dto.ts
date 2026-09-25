import { ApiProperty } from '@nestjs/swagger';

import { CategoryDto } from './category.dto';

export class AdminCategoryDto extends CategoryDto {
  @ApiProperty({
    description:
      'Businesses sitting on this very category, primary or additional, in any status. A parent ' +
      'counts only its own — the admin tree sums its children.',
  })
  businessesCount!: number;

  @ApiProperty({ description: 'Needs posted on this very category, in any status.' })
  needsCount!: number;

  @ApiProperty({ description: 'Direct subcategories.' })
  childrenCount!: number;
}
