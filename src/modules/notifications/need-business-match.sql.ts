import { Prisma } from '@prisma/client';
import { buildAnyTermMatchSql } from 'src/modules/business/public/sql/fragments/related-search.sql';

/**
 * Related-service terms resolved from one need's description, with the generic search terms
 * they are matched under. Resolved up front because both lookups are async and the SQL layer
 * is not.
 */
export interface NeedRelatedTerms {
  /** As returned by `ServiceRelationsService.getRelatedTerms` — normalized and capped. */
  terms: readonly string[];
  genericSearchTerms: readonly string[];
}

/**
 * Whether a business offers a need by category alone: one of its categories is the need's
 * category or a subcategory of it. A top-level need reaches every subcategory of its section, a
 * subcategory need only that subcategory; for a childless category this is plain equality. EXISTS,
 * so a business sitting in two matching subcategories still counts once.
 *
 * The single definition of the category half of matching -- dispatch, the counters, the
 * marketplace feed and need availability all use it, and `NeedMatchingService.loadCategoryReach`
 * mirrors it in memory. A second copy that compares against `Business.categoryId` would quietly
 * drop every need of a parent section and every need of an additional subcategory.
 *
 * @param needCategory the need's category — a bound id or a column reference.
 * @param businessId the business — a bound id or a column reference.
 */
export function buildCategoryMatchSql(
  needCategory: Prisma.Sql,
  businessId: Prisma.Sql,
): Prisma.Sql {
  return Prisma.sql`EXISTS (
    SELECT 1
    FROM business_categories bc
    JOIN categories c ON c.id = bc."categoryId"
    WHERE bc."businessId" = ${businessId}
      AND (c.id = ${needCategory} OR c."parentId" = ${needCategory})
  )`;
}

/**
 * `buildCategoryMatchSql` as a Prisma filter on `businesses`, for counts and aggregates over the
 * businesses a need of this category would reach by category.
 */
export function businessOffersCategoryWhere(categoryId: string): Prisma.BusinessWhereInput {
  return {
    businessCategories: {
      some: { category: { OR: [{ id: categoryId }, { parentId: categoryId }] } },
    },
  };
}

/**
 * What a business must offer to match a need — everything except status and service area,
 * which the callers apply themselves.
 *
 * The category match (`buildCategoryMatchSql`), OR anything a search for one of the related
 * terms would find (see `buildAnyTermMatchSql`). A need has no service field, only a category
 * and free text, so the terms come from the description.
 *
 * With no related terms this is exactly the category match: an empty dictionary changes nothing.
 *
 * Shared by the need-created dispatch and the match-counter refresh, so the number of matched
 * businesses a need shows cannot depend on which of the two wrote it last.
 *
 * @param needCategory the need's category — a bound id or a column reference.
 */
export function buildNeedBusinessMatchSql(
  needCategory: Prisma.Sql,
  related: NeedRelatedTerms,
  businessAlias = 'b',
): Prisma.Sql {
  const categoryMatch = buildCategoryMatchSql(needCategory, Prisma.raw(`${businessAlias}."id"`));
  const relatedMatch = buildAnyTermMatchSql(
    related.terms,
    related.genericSearchTerms,
    businessAlias,
  );

  return relatedMatch ? Prisma.sql`(${categoryMatch} OR ${relatedMatch})` : categoryMatch;
}
