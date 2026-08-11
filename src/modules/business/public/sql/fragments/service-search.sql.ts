import { Prisma } from '@prisma/client';

import { partitionSearchTokens } from '../../query/generic-search-terms';
import { NormalizedBusinessesQuery } from '../../query/normalize-businesses-query';

// Matches if the token is a substring of `column`, OR is a close trigram match
// via pg_trgm's word_similarity (`<%`, index-accelerated with gin_trgm_ops) —
// catches related word forms (e.g. "photographer" vs "Photography", "services"
// vs "Service") that don't share a literal substring. Each value is bound as a
// parameter, not concatenated into the SQL text, so this stays injection-safe.
function buildFieldMatchSql(column: Prisma.Sql, token: string): Prisma.Sql {
  return Prisma.sql`(${column} ILIKE ${'%' + token + '%'} OR ${token} <% ${column})`;
}

// A single token matched against ALL searchable fields. Callers AND these
// together, so a business has to account for every token of the query — but
// each token may land in a different field.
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

export function buildServiceSearchSql(
  query: NormalizedBusinessesQuery,
  businessAlias = 'b',
): Prisma.Sql {
  const { search, searchTokens, genericSearchTerms, priceMin, priceMax } = query;

  if (!search) {
    return Prisma.empty;
  }

  // Falls back to the whole phrase if tokenization somehow yields nothing
  // (shouldn't happen — tokenizeSearch already guarantees at least one token).
  const tokens = searchTokens && searchTokens.length > 0 ? searchTokens : [search];
  const hasPriceFilter = priceMin !== undefined || priceMax !== undefined;

  // Every token must match, otherwise a query like "Courier services" admits any
  // business that happens to have "services" somewhere. Generic terms are the
  // exception — requiring them would drop businesses that are a genuine match on
  // the meaningful part of the query.
  const { required } = partitionSearchTokens(tokens, genericSearchTerms);

  return Prisma.sql`
    AND (${Prisma.join(
      required.map((token) => buildTokenMatchSql(token, businessAlias)),
      ' AND ',
    )})
    ${
      hasPriceFilter
        ? Prisma.sql`
            AND (
              EXISTS (
                SELECT 1
                FROM business_services sp
                WHERE sp."businessId" = ${Prisma.raw(businessAlias)}.id
                  AND sp.status = 'ACTIVE'
                  AND sp.price BETWEEN ${priceMin ?? 0} AND ${priceMax ?? 1000000}
              )
              OR (
                NOT EXISTS (
                  SELECT 1
                  FROM business_services sp2
                  WHERE sp2."businessId" = ${Prisma.raw(businessAlias)}.id
                    AND sp2.status = 'ACTIVE'
                )
                AND ${Prisma.raw(businessAlias)}.price BETWEEN ${priceMin ?? 0} AND ${priceMax ?? 1000000}
              )
            )
          `
        : Prisma.empty
    }
  `;
}
