import { Prisma } from '@prisma/client';

import { NormalizedBusinessesQuery } from '../../query/normalize-businesses-query';

export function buildBaseBusinessFiltersSql(
  query: NormalizedBusinessesQuery,
  alias = 'b',
): Prisma.Sql {
  const { categoryIds, city, userId } = query;

  return Prisma.sql`
    ${
      // The caller's own business never shows up in their search — same self-dealing rule as the
      // needs marketplace. By ownership, not by account mode: there is no mode in which an owner
      // needs to find and book themselves. Every list and the count share this fragment.
      userId ? Prisma.sql`AND ${Prisma.raw(alias)}."ownerUserId" <> ${userId}` : Prisma.empty
    }
    ${
      // By any of the business's categories, not just the primary one, and by the category's
      // subcategories too. EXISTS rather than JOIN: a business sitting in two matching
      // subcategories must still come back once.
      categoryIds?.length
        ? Prisma.sql`
      AND EXISTS (
        SELECT 1
        FROM business_categories bc
        WHERE bc."businessId" = ${Prisma.raw(alias)}."id"
          AND bc."categoryId" IN (${Prisma.join(categoryIds)})
      )
    `
        : Prisma.empty
    }
    ${
      city
        ? Prisma.sql`
      AND EXISTS (
        SELECT 1
        FROM addresses a
        WHERE a."businessId" = ${Prisma.raw(alias)}."id"
          AND a.city = ${city}
      )
    `
        : Prisma.empty
    }
  `;
}
