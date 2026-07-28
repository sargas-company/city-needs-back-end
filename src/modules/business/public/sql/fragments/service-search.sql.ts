import { Prisma } from '@prisma/client';

import { NormalizedBusinessesQuery } from '../../query/normalize-businesses-query';

// Matches if ANY token is a substring of `column` (each `%token%` is bound as a
// parameter, not concatenated into the SQL text, so this stays injection-safe).
function buildTokenIlikeOrSql(column: Prisma.Sql, tokens: string[]): Prisma.Sql {
  return Prisma.join(
    tokens.map((token) => Prisma.sql`${column} ILIKE ${'%' + token + '%'}`),
    ' OR ',
  );
}

export function buildServiceSearchSql(
  query: NormalizedBusinessesQuery,
  businessAlias = 'b',
): Prisma.Sql {
  const { search, searchTokens, priceMin, priceMax } = query;

  if (!search) {
    return Prisma.empty;
  }

  // Falls back to the whole phrase if tokenization somehow yields nothing
  // (shouldn't happen — tokenizeSearch already guarantees at least one token).
  const tokens = searchTokens && searchTokens.length > 0 ? searchTokens : [search];
  const hasPriceFilter = priceMin !== undefined || priceMax !== undefined;

  return Prisma.sql`
    AND (
      (${buildTokenIlikeOrSql(Prisma.sql`${Prisma.raw(businessAlias)}.name`, tokens)})
      OR EXISTS (
        SELECT 1
        FROM business_services s
        WHERE s."businessId" = ${Prisma.raw(businessAlias)}.id
          AND s.status = 'ACTIVE'
          AND (${buildTokenIlikeOrSql(Prisma.sql`s.name`, tokens)})
      )
    )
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
