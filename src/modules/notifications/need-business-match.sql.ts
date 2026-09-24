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
 * What a business must offer to match a need — everything except status and service area,
 * which the callers apply themselves.
 *
 * One of the business's categories is the need's category or its subcategory, OR anything a
 * search for one of the related terms would find (see `buildAnyTermMatchSql`). A need has no
 * service field, only a category and free text, so the terms come from the description.
 *
 * A top-level need reaches every subcategory of its section, a subcategory need only that
 * subcategory; for a childless category this is the plain equality it used to be. EXISTS, so a
 * business sitting in two matching subcategories is still matched once.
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
  const categoryMatch = Prisma.sql`EXISTS (
    SELECT 1
    FROM business_categories bc
    JOIN categories c ON c.id = bc."categoryId"
    WHERE bc."businessId" = ${Prisma.raw(businessAlias)}."id"
      AND (c.id = ${needCategory} OR c."parentId" = ${needCategory})
  )`;
  const relatedMatch = buildAnyTermMatchSql(
    related.terms,
    related.genericSearchTerms,
    businessAlias,
  );

  return relatedMatch ? Prisma.sql`(${categoryMatch} OR ${relatedMatch})` : categoryMatch;
}
