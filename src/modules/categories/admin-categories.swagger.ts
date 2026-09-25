import { applyDecorators } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';

import { AdminCategoryDto } from './dto/admin-category.dto';

const TAG = 'Admin Categories';

const CACHE_NOTE =
  'Search picks the change up immediately on this instance and within a minute on the others.';

export function SwaggerListAdminCategories() {
  return applyDecorators(
    ApiTags(TAG),
    ApiBearerAuth(),
    ApiOperation({
      summary: 'List every category with usage counters',
      description:
        'Flat list, top-level categories and subcategories alike, sorted by title. Build the ' +
        'tree from `parentId`. Hidden (`isSelectable: false`) categories are included.',
    }),
    ApiResponse({ status: 200, type: AdminCategoryDto, isArray: true }),
  );
}

export function SwaggerCreateAdminCategory() {
  return applyDecorators(
    ApiTags(TAG),
    ApiBearerAuth(),
    ApiOperation({
      summary: 'Create a category or a subcategory',
      description: `Pass \`parentId\` to create a subcategory. ${CACHE_NOTE}`,
    }),
    ApiResponse({ status: 201, type: AdminCategoryDto }),
    ApiResponse({
      status: 400,
      description:
        'Payload fails validation, the parent does not exist, or the parent is itself a ' +
        'subcategory (`CATEGORY_TREE_TOO_DEEP`)',
    }),
    ApiResponse({
      status: 409,
      description:
        '`CATEGORY_ALREADY_EXISTS` — title or slug taken; `PARENT_CATEGORY_HAS_BUSINESSES` — ' +
        'the parent holds businesses, move them to a subcategory first (`businessesCount`)',
    }),
  );
}

export function SwaggerUpdateAdminCategory() {
  return applyDecorators(
    ApiTags(TAG),
    ApiBearerAuth(),
    ApiOperation({
      summary: 'Edit a category',
      description:
        'Partial update. `parentId: null` moves a subcategory to the top level. The slug ' +
        'cannot be changed. Moving a category re-matches active needs. ' +
        'Changing `requiresVerification` or `gracePeriodHours` applies to onboarding, profile ' +
        'moves and checkout from now on; grace deadlines already set are not recalculated. ' +
        CACHE_NOTE,
    }),
    ApiResponse({ status: 200, type: AdminCategoryDto }),
    ApiResponse({
      status: 400,
      description:
        'Payload fails validation, the new parent does not exist, or the move would make a ' +
        'third level (`CATEGORY_TREE_TOO_DEEP`)',
    }),
    ApiResponse({ status: 404, description: 'Category not found' }),
    ApiResponse({
      status: 409,
      description:
        '`CATEGORY_ALREADY_EXISTS` — title taken; `PARENT_CATEGORY_HAS_BUSINESSES` — the new ' +
        'parent holds businesses; `CATEGORY_HAS_MULTI_CATEGORY_BUSINESSES` — businesses sit on ' +
        'this category together with other categories of its section, the move would split ' +
        'them (`businessesCount`)',
    }),
  );
}

export function SwaggerDeleteAdminCategory() {
  return applyDecorators(
    ApiTags(TAG),
    ApiBearerAuth(),
    ApiOperation({
      summary: 'Delete an unused category',
      description:
        'Only a category without subcategories, businesses and needs can be deleted. To retire ' +
        `a category in use, set \`isSelectable: false\` instead. ${CACHE_NOTE}`,
    }),
    ApiResponse({ status: 200, description: 'Deleted' }),
    ApiResponse({ status: 404, description: 'Category not found' }),
    ApiResponse({
      status: 409,
      description:
        '`CATEGORY_HAS_SUBCATEGORIES` (`childrenCount`) or `CATEGORY_IN_USE` ' +
        '(`businessesCount`, `needsCount`)',
    }),
  );
}
