import { Prisma } from '@prisma/client';

import { buildAvailabilitySql } from './availability.sql';
import { buildRelatedSearchSql } from './related-search.sql';
import { buildServiceSearchSql } from './service-search.sql';
import { NormalizedBusinessesQuery } from '../../query/normalize-businesses-query';

/**
 * The "what does the business offer" condition, shared by every list builder
 * and the count query so they cannot disagree on it:
 *
 * - `relatedSearch` ("more options") — OR over related terms, see
 *   `buildRelatedSearchSql`;
 * - `availabilityDate` — a service with a free slot, see `buildAvailabilitySql`;
 * - otherwise the exact search, see `buildServiceSearchSql` (empty without
 *   `search`).
 */
export function buildSearchFilterSql(
  query: NormalizedBusinessesQuery,
  businessAlias = 'b',
): Prisma.Sql {
  if (query.relatedSearch) {
    return buildRelatedSearchSql(query.relatedSearch, businessAlias);
  }

  return query.availabilityDate
    ? buildAvailabilitySql(query, businessAlias)
    : buildServiceSearchSql(query, businessAlias);
}
