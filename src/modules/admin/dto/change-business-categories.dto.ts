import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayUnique, IsArray, IsOptional, IsUUID } from 'class-validator';
import { MAX_ADDITIONAL_CATEGORIES } from 'src/modules/categories/business-category-selection';

export class ChangeBusinessCategoriesDto {
  @ApiProperty({
    description:
      'New main category. Must have no subcategories: a subcategory, or a top-level category ' +
      'without any. Unlike the owner, the admin may pick one that requires verification without ' +
      'an approved verification: the move then counts in place of that verification, with no ' +
      'grace period and nothing left for the owner to do.',
  })
  @IsUUID()
  categoryId!: string;

  @ApiPropertyOptional({
    type: [String],
    description:
      'Full replacement of the other subcategories the business also offers, from the same ' +
      'category as the main one. Omitted or empty — the business keeps no additional ' +
      'categories. The main category is ignored here. ' +
      `At most ${MAX_ADDITIONAL_CATEGORIES}.`,
  })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsUUID('all', { each: true })
  additionalCategoryIds?: string[];
}
