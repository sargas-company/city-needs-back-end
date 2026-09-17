import { Prisma } from '@prisma/client';

import { buildAllTokensMatchSql } from './search-match.sql';
import { tokenizeSearch } from '../../query/tokenize-search';

export type RelatedSearchInput = {
  /**
   * Related terms for the user's search, as returned by
   * `ServiceRelationsService.getRelatedTerms` — already normalized and capped.
   */
  terms: readonly string[];
  /** Ids already shown in the exact results; never returned again. */
  excludeIds?: readonly string[];
  /** Same admin-managed generic terms the exact search ignores. */
  genericSearchTerms?: readonly string[];
};

/**
 * A business matches when it would be found by searching for ANY of `terms`:
 * terms are OR-ed, while the words inside one term are still AND-ed exactly
 * like the exact search does it (same fields, same `ILIKE` + `<%` pair, same
 * GIN indexes). So "basement finishing" does not admit every business that
 * merely mentions "basement".
 *
 * `null` when no term is matchable. Deliberately not a "match nothing"
 * fragment: callers differ in what no terms mean — "more options" shows
 * nothing, need matching falls back to the category alone.
 */
export function buildAnyTermMatchSql(
  terms: readonly string[],
  genericSearchTerms: readonly string[],
  businessAlias: string,
): Prisma.Sql | null {
  // tokenizeSearch falls back to the raw phrase when nothing survives, so a
  // blank term would become `ILIKE '%%'` — drop blanks before tokenizing.
  // Terms that reduce to the same token set would repeat the same condition.
  const tokenSets = new Map<string, string[]>();

  for (const term of terms) {
    if (term.trim().length === 0) continue;

    const tokens = tokenizeSearch(term);
    tokenSets.set([...tokens].sort().join(' '), tokens);
  }

  if (tokenSets.size === 0) {
    return null;
  }

  return Prisma.sql`(${Prisma.join(
    [...tokenSets.values()].map((tokens) =>
      buildAllTokensMatchSql(tokens, genericSearchTerms, businessAlias),
    ),
    ' OR ',
  )})`;
}

/**
 * "More options" counterpart of `buildServiceSearchSql`: `buildAnyTermMatchSql`
 * over the related terms, minus the ids already shown.
 *
 * Unlike the exact fragment, no terms means no matches (`AND FALSE`), not "no
 * filter": an empty dictionary must never turn into the whole catalogue.
 */
export function buildRelatedSearchSql(
  { terms, excludeIds = [], genericSearchTerms = [] }: RelatedSearchInput,
  businessAlias = 'b',
): Prisma.Sql {
  const match = buildAnyTermMatchSql(terms, genericSearchTerms, businessAlias);

  if (!match) {
    return Prisma.sql`AND FALSE`;
  }

  const ids = [...new Set(excludeIds)];

  return Prisma.sql`
    AND ${match}
    ${
      ids.length > 0
        ? Prisma.sql`AND ${Prisma.raw(businessAlias)}.id NOT IN (${Prisma.join(ids)})`
        : Prisma.empty
    }
  `;
}
