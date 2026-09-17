import { Prisma } from '@prisma/client';

import { partitionSearchTokens } from '../../query/generic-search-terms';

// Shared by service-search.sql.ts (exact results) and related-search.sql.ts
// ("more options"). Both must match a token the same way — same fields, same
// operators, same indexes — otherwise the two result lists drift apart.

// Matches if the token is a substring of `column`, OR is a close trigram match
// via pg_trgm's word_similarity (`<%`, index-accelerated with gin_trgm_ops) —
// catches related word forms (e.g. "photographer" vs "Photography", "services"
// vs "Service") that don't share a literal substring. Each value is bound as a
// parameter, not concatenated into the SQL text, so this stays injection-safe.
export function buildFieldMatchSql(column: Prisma.Sql, token: string): Prisma.Sql {
  return Prisma.sql`(${column} ILIKE ${'%' + token + '%'} OR ${token} <% ${column})`;
}

// A single token matched against ALL searchable fields. Each token may land in
// a different field.
function buildTokenMatchSql(token: string, businessAlias: string): Prisma.Sql {
  return Prisma.sql`(
    ${buildFieldMatchSql(Prisma.sql`${Prisma.raw(businessAlias)}.name`, token)}
    OR EXISTS (
      SELECT 1
      FROM business_services s
      WHERE s."businessId" = ${Prisma.raw(businessAlias)}.id
        AND s.status = 'ACTIVE'
        AND ${buildFieldMatchSql(Prisma.sql`s.name`, token)}
    )
    OR EXISTS (
      SELECT 1
      FROM categories c
      WHERE c.id = ${Prisma.raw(businessAlias)}."categoryId"
        AND ${buildFieldMatchSql(Prisma.sql`c.title`, token)}
    )
  )`;
}

/**
 * The tokens a business must account for, joined with AND.
 *
 * Every token must match, otherwise a query like "Courier services" admits any
 * business that happens to have "services" somewhere. Generic terms are the
 * exception — requiring them would drop businesses that are a genuine match on
 * the meaningful part of the query.
 *
 * `tokens` must be non-empty.
 */
export function buildAllTokensMatchSql(
  tokens: readonly string[],
  genericSearchTerms: readonly string[],
  businessAlias: string,
): Prisma.Sql {
  const { required } = partitionSearchTokens([...tokens], genericSearchTerms);

  return Prisma.sql`(${Prisma.join(
    required.map((token) => buildTokenMatchSql(token, businessAlias)),
    ' AND ',
  )})`;
}
