import { OmitType, PartialType } from '@nestjs/swagger';

import { CreateCategoryDto } from './create-category.dto';

/**
 * Every field optional; `null` clears the nullable ones and is rejected for the rest. The slug
 * is left out on purpose: apps and migrations address categories by it.
 */
export class UpdateCategoryDto extends PartialType(OmitType(CreateCategoryDto, ['slug'] as const), {
  skipNullProperties: false,
}) {}
