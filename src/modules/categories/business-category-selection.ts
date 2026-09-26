import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

const PRIMARY_CATEGORY_SELECT = {
  id: true,
  slug: true,
  parentId: true,
  isSelectable: true,
  requiresVerification: true,
  gracePeriodHours: true,
  _count: { select: { children: true } },
} satisfies Prisma.CategorySelect;

/** How many other subcategories a business may offer on top of its main one. */
export const MAX_ADDITIONAL_CATEGORIES = 10;

export type PrimaryBusinessCategory = Prisma.CategoryGetPayload<{
  select: typeof PRIMARY_CATEGORY_SELECT;
}>;

export interface BusinessCategorySelection {
  /** Goes to `Business.categoryId`: decides verification, billing, the badge and admin stats. */
  primary: PrimaryBusinessCategory;
  /** Every row `business_categories` must hold: the primary first, then the deduplicated extras. */
  categoryIds: string[];
}

/**
 * The single place that decides which categories a business may sit in — onboarding, the
 * owner's profile edit and the admin all go through it.
 *
 * A business sits on categories without children: a subcategory, or a top-level category that
 * has none. "Has no children" rather than "has a parent", because the childless top-level
 * categories (Community, Other, ...) are still valid homes for a business.
 *
 * Additional categories must share the primary one's parent. That rule lives here and nowhere
 * else — not in the schema, SQL or UI — so allowing businesses to span sections later means
 * relaxing this function only.
 *
 * Reads the database directly rather than the cached tree: a write must not be validated
 * against a snapshot that is up to a minute stale.
 */
export async function resolveBusinessCategorySelection(
  db: Prisma.TransactionClient,
  primaryCategoryId: string,
  additionalCategoryIds: readonly string[] = [],
): Promise<BusinessCategorySelection> {
  const primary = await db.category.findUnique({
    where: { id: primaryCategoryId },
    select: PRIMARY_CATEGORY_SELECT,
  });

  if (!primary) throw new BadRequestException('Category does not exist');
  if (primary._count.children > 0) throw new BadRequestException('Select a subcategory');
  if (!primary.isSelectable) {
    throw new BadRequestException('Category is not available for selection');
  }

  // Repeating the primary or listing an id twice is not a user mistake, so it is folded away
  // instead of rejected.
  const extraIds = [...new Set(additionalCategoryIds)].filter((id) => id !== primary.id);

  if (extraIds.length === 0) {
    return { primary, categoryIds: [primary.id] };
  }

  // Counted after folding, so a repeated id or the primary itself never pushes a valid pick over.
  if (extraIds.length > MAX_ADDITIONAL_CATEGORIES) {
    throw new BadRequestException(
      `At most ${MAX_ADDITIONAL_CATEGORIES} additional categories are allowed`,
    );
  }

  // A top-level primary has no section to share, so it takes no additional categories.
  if (primary.parentId === null) {
    throw new BadRequestException(
      'Additional categories are only allowed for a subcategory as the main category',
    );
  }

  const extras = await db.category.findMany({
    where: { id: { in: extraIds } },
    select: {
      id: true,
      parentId: true,
      isSelectable: true,
      _count: { select: { children: true } },
    },
  });

  if (extras.length !== extraIds.length) {
    throw new BadRequestException('Some additional categories do not exist');
  }

  for (const extra of extras) {
    if (extra._count.children > 0 || !extra.isSelectable) {
      throw new BadRequestException('Some additional categories are not available for selection');
    }
    if (extra.parentId !== primary.parentId) {
      throw new BadRequestException(
        'Additional categories must belong to the same category as the main one',
      );
    }
  }

  return { primary, categoryIds: [primary.id, ...extraIds] };
}
