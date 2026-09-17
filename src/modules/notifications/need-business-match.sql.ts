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
 * The need's category, OR anything a search for one of the related terms would find (see
 * `buildAnyTermMatchSql`). A need has no service field, only a category and free text, so the
 * terms come from the description.
 *
 * With no related terms this is exactly the category comparison matching used before the
 * dictionary existed: an empty dictionary changes nothing.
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
  const categoryMatch = Prisma.sql`${Prisma.raw(businessAlias)}."categoryId" = ${needCategory}`;
  const relatedMatch = buildAnyTermMatchSql(
    related.terms,
    related.genericSearchTerms,
    businessAlias,
  );

  return relatedMatch ? Prisma.sql`(${categoryMatch} OR ${relatedMatch})` : categoryMatch;
}
