import { Prisma } from '@prisma/client';

import { NormalizedBusinessesQuery } from '../../query/normalize-businesses-query';

export function buildBaseBusinessFiltersSql(
  query: NormalizedBusinessesQuery,
  alias = 'b',
): Prisma.Sql {
  const { categoryId, city, userId } = query;

  return Prisma.sql`
    ${
      // The caller's own business never shows up in their search — same self-dealing rule as the
      // needs marketplace. By ownership, not by account mode: there is no mode in which an owner
      // needs to find and book themselves. Every list and the count share this fragment.
      userId ? Prisma.sql`AND ${Prisma.raw(alias)}."ownerUserId" <> ${userId}` : Prisma.empty
    }
    ${categoryId ? Prisma.sql`AND ${Prisma.raw(alias)}."categoryId" = ${categoryId}` : Prisma.empty}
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
