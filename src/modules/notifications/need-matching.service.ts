import { Injectable, Logger } from '@nestjs/common';
import { BusinessStatus, NeedNotificationSource, Prisma } from '@prisma/client';
import { withinServiceAreaSql } from 'src/common/sql/geo-distance.sql';
import { buildNeedReceivedInCategorySql } from 'src/modules/admin/sql/needs-received-in-category.sql';
import { buildAnyTermMatchSql } from 'src/modules/business/public/sql/fragments/related-search.sql';
import { NEED_ACTIVE_STATUSES } from 'src/modules/needs/need-status.constants';
import { SearchTermsService } from 'src/modules/search-terms/search-terms.service';
import { ServiceRelationsService } from 'src/modules/service-relations/service-relations.service';
import { PrismaService } from 'src/prisma/prisma.service';

import { buildNeedBusinessMatchSql } from './need-business-match.sql';

import type { NeedRelatedTerms } from './need-business-match.sql';
import type { BusinessRematchOptions } from './need-matching.jobs';
import type { NeedsReceivedBusinessSql } from 'src/modules/admin/sql/needs-received-in-category.sql';

type DbClient = PrismaService | Prisma.TransactionClient;

export interface NeedMatchPair {
  needId: string;
  businessId: string;
}

/** A need as far as deciding whether a given business offers it. */
export interface NeedToMatch {
  id: string;
  categoryId: string;
  related: NeedRelatedTerms;
}

/**
 * How many pushes a business may get about needs it newly matches after changing its services or
 * name, within `SERVICE_MATCH_PUSH_WINDOW_MS`.
 *
 * Shared across rematch jobs, not per job: an owner adding five services in a row queues five
 * rematches, and a per-job cap would let each of them spend its own budget. The newest needs win
 * it; the rest are in the feed.
 */
export const SERVICE_MATCH_PUSH_CAP = 10;
export const SERVICE_MATCH_PUSH_WINDOW_MS = 30 * 60 * 1000;

/** What a business rematch leaves for the caller to send. */
export interface BusinessRematchResult {
  businessId: string;
  ownerUserId: string;
  /**
   * Needs to push about, newest first. Their delivery rows are already written, which is what
   * reserves the budget and keeps a retry or a parallel dispatch from sending a second push.
   */
  needIdsToNotify: string[];
}

/** `BusinessRematchResult` before the match counters are refreshed. */
export interface BusinessMatchResult extends BusinessRematchResult {
  /** Needs that gained or lost this business; their match counters are out of date. */
  changedNeedIds: string[];
}

/** Needs a rematch of every active need evaluates per transaction. */
export const REMATCH_NEEDS_CHUNK_SIZE = 200;

/**
 * Safety ceiling on how many needs one business rematch looks at — the same ceiling as the
 * service-area backfill. A REMOTE business reaches every active need, and needs live 24 hours,
 * so this is only ever hit by a large backlog; the newest needs win it.
 */
export const REMATCH_BUSINESS_MAX_NEEDS = 500;

/** Waiting for the lock counts against the timeout; rematches are short and rare. */
const REMATCH_TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 60_000 };

type NeedsCursor = { createdAt: Date; id: string };

interface RematchChunkResult {
  evaluated: number;
  added: number;
  removed: number;
  changedNeedIds: string[];
  /** Where the next chunk starts, or `null` when this one was the last. */
  next: NeedsCursor | null;
}

/**
 * Serializes every job that removes matches.
 *
 * Two rematches reading different states and finishing in the wrong order would let the older
 * read win: a business adds "drywall", then "tile", and the first job, finishing last, deletes
 * the matches the second one added for tile. Under one lock the job that starts later also
 * reads later, so the last write is always the one made from the latest state.
 *
 * Transaction-scoped, so it cannot leak past a crashed job. One key for business and dictionary
 * rematches alike, because a dictionary rematch rewrites the rows of every business.
 */
async function lockRematches(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('need_business_matches'))`;
}

/** The business row in `refreshMatchCounters`, aliased `b`, its location `l`. */
const COUNTED_BUSINESS: NeedsReceivedBusinessSql = {
  id: Prisma.raw('b.id'),
  createdAt: Prisma.raw('b."createdAt"'),
  categoryId: Prisma.raw('b."categoryId"'),
  primaryCategorySince: Prisma.raw('b."primaryCategorySince"'),
  point: { lat: Prisma.raw('l.lat'), lng: Prisma.raw('l.lng') },
  serviceArea: {
    type: Prisma.raw('b."serviceAreaType"'),
    radiusKm: Prisma.raw('b."serviceRadiusKm"'),
  },
};

const pairKey = ({ needId, businessId }: NeedMatchPair) => `${needId}\n${businessId}`;

/**
 * Decides which businesses match which needs and keeps `need_business_matches` in step with it.
 *
 * A business matches a need when it is ACTIVE, is not the need's author, the need lies inside its
 * service area, and it offers the need: the need's category, or a related-service term resolved
 * from the need's description (`buildNeedBusinessMatchSql`).
 */
@Injectable()
export class NeedMatchingService {
  private readonly logger = new Logger(NeedMatchingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly serviceRelations: ServiceRelationsService,
    private readonly searchTerms: SearchTermsService,
  ) {}

  /**
   * Related-service terms for each description, in the same order.
   *
   * `strict: false` serves the dictionary from the search cache and never throws — a dictionary
   * that cannot be read degrades matching to the category alone, which is what the push
   * dispatch wants: reaching businesses by category beats reaching no one. `strict: true` reads
   * both tables fresh and throws, for jobs that remove matches or would otherwise silently miss
   * them; such a job fails before it writes anything and BullMQ retries it.
   */
  async resolveRelatedTerms(
    descriptions: string[],
    { strict }: { strict: boolean },
  ): Promise<NeedRelatedTerms[]> {
    let termLists: string[][];

    if (strict) {
      const resolve = await this.serviceRelations.loadRelatedTermsResolver();
      termLists = descriptions.map(resolve);
    } else {
      termLists = await Promise.all(
        descriptions.map((description) => this.serviceRelations.getRelatedTerms(description)),
      );
    }

    // Generic terms only shape the related half of the match: skip the read when nothing
    // resolved, which keeps a need the dictionary does not cover on exactly the old query.
    let genericSearchTerms: string[] = [];

    if (termLists.some((terms) => terms.length > 0)) {
      genericSearchTerms = strict
        ? await this.searchTerms.loadActiveTerms()
        : await this.searchTerms.getActiveTerms();
    }

    return termLists.map((terms) => ({ terms, genericSearchTerms }));
  }

  /**
   * Categories whose needs this business offers by category alone: every category it sits in,
   * primary or additional, plus the parent of each -- a need posted on a whole section reaches
   * its subcategories. The in-memory twin of `buildCategoryMatchSql`, for callers that decide
   * need by need.
   */
  async loadCategoryReach(client: DbClient, businessId: string): Promise<Set<string>> {
    const rows = await client.businessCategory.findMany({
      where: { businessId },
      select: { categoryId: true, category: { select: { parentId: true } } },
    });

    const reach = new Set<string>();
    for (const row of rows) {
      reach.add(row.categoryId);
      if (row.category.parentId) reach.add(row.category.parentId);
    }
    return reach;
  }

  /**
   * Ids of the `needs` this business offers — by category (`categoryReach`, see
   * `loadCategoryReach`), or by a related term. Status, author and service area are the
   * caller's to check.
   *
   * One query however many needs: needs sharing a term list share a condition, and every
   * distinct condition is evaluated against this one business row at once.
   */
  async findNeedsOfferedBy(
    client: DbClient,
    business: { id: string; categoryReach: ReadonlySet<string> },
    needs: NeedToMatch[],
  ): Promise<Set<string>> {
    const offered = new Set<string>();
    const groups = new Map<string, { match: Prisma.Sql; needIds: string[] }>();

    for (const need of needs) {
      if (business.categoryReach.has(need.categoryId)) {
        offered.add(need.id);
        continue;
      }

      const key = need.related.terms.join('\n');
      let group = groups.get(key);

      if (!group) {
        const match = buildAnyTermMatchSql(
          need.related.terms,
          need.related.genericSearchTerms,
          'b',
        );

        if (!match) {
          continue;
        }

        group = { match, needIds: [] };
        groups.set(key, group);
      }

      group.needIds.push(need.id);
    }

    if (groups.size === 0) {
      return offered;
    }

    const groupList = [...groups.values()];

    const rows = await client.$queryRaw<{ matches: boolean[] }[]>`
      SELECT ARRAY[${Prisma.join(groupList.map((group) => group.match))}]::boolean[] AS matches
        FROM businesses b
       WHERE b.id = ${business.id}
    `;

    (rows[0]?.matches ?? []).forEach((matches, i) => {
      if (matches) {
        groupList[i].needIds.forEach((needId) => offered.add(needId));
      }
    });

    return offered;
  }

  /**
   * Stores matches, and records the ones outside the business's primary category in the exposure
   * history that outlives them. Pairs already stored are left as they are, in both tables — so a
   * pair's first exposure keeps its time.
   *
   * Only pairs where the need is from another category than the business's primary go into the
   * history — a related service, an additional subcategory, a need posted on its whole section:
   * a match inside the primary category is already counted by the category-and-service-area
   * half of the admin report, and a copy of it would only grow a table that is never trimmed,
   * with rows nothing reads. Categories are compared as stored at the moment of the match; when
   * the primary is later replaced, `changeBusinessCategories` copies its needs over.
   */
  async recordMatches(client: DbClient, pairs: NeedMatchPair[]): Promise<void> {
    if (pairs.length === 0) {
      return;
    }

    await client.needBusinessMatch.createMany({ data: pairs, skipDuplicates: true });

    await client.$executeRaw`
      INSERT INTO need_business_exposures ("needId", "businessId")
      SELECT n.id, b.id
        FROM (VALUES ${Prisma.join(
          pairs.map((pair) => Prisma.sql`(${pair.needId}::text, ${pair.businessId}::text)`),
        )}) AS s("needId", "businessId")
        JOIN needs n ON n.id = s."needId"
        JOIN businesses b ON b.id = s."businessId"
       WHERE n."categoryId" <> b."categoryId"
      ON CONFLICT DO NOTHING
    `;
  }

  /**
   * Re-evaluates the active needs one business can match, after something that decides matching
   * changed on its side: it became ACTIVE, or its services or name changed.
   *
   * Looks at needs inside its service area, plus needs it already has a match for wherever they
   * are, so that a match it no longer qualifies for is found too. Adds the matches it now has
   * and removes the ones it lost — see `removeMatchesWithoutOffer` for which of those survive.
   *
   * With `notifyNewMatches` — a change to the business's services, name or categories — the
   * needs it newly matches are also reserved for a push, within the shared
   * `SERVICE_MATCH_PUSH_CAP`; the caller sends them. Without it — the business just became
   * ACTIVE — they only appear in its feed: a fresh business is not greeted with a push for every
   * need already in the marketplace. Needs its own categories cover are pushed only with
   * `notifyCategoryMatches`, see `BusinessRematchOptions`.
   *
   * Returns `null` for a business that cannot match anything.
   */
  async rematchBusiness(
    businessId: string,
    options: BusinessRematchOptions,
  ): Promise<BusinessRematchResult | null> {
    const result = await this.matchBusiness(businessId, options);

    if (!result) {
      return null;
    }

    await this.refreshMatchCounters(result.changedNeedIds);

    return {
      businessId: result.businessId,
      ownerUserId: result.ownerUserId,
      needIdsToNotify: result.needIdsToNotify,
    };
  }

  /**
   * The matching half of `rematchBusiness`: the locked transaction alone, without the counter
   * refresh after it. For a caller that has to act between the two — send the pushes once the
   * reservation is committed, or queue the refresh itself when it fails.
   *
   * `maxWait` bounds the wait for the rematch lock. A request-time caller passes a short one:
   * a rematch of every active need holds the lock chunk by chunk, and a request must not hang
   * behind it — it falls back to the queue instead.
   */
  async matchBusiness(
    businessId: string,
    { notifyNewMatches, notifyCategoryMatches = false }: BusinessRematchOptions,
    { maxWait = REMATCH_TRANSACTION_OPTIONS.maxWait }: { maxWait?: number } = {},
  ): Promise<BusinessMatchResult | null> {
    const result = await this.prisma.$transaction(
      async (tx) => {
        await lockRematches(tx);

        const business = await tx.business.findUnique({
          where: { id: businessId },
          select: {
            id: true,
            ownerUserId: true,
            status: true,
            serviceAreaType: true,
            serviceRadiusKm: true,
            location: { select: { lat: true, lng: true } },
          },
        });

        // Same gates as the dispatch: such a business matches nothing new. Its existing matches
        // are left alone — a suspended business cannot open its feed, and reactivation queues a
        // rematch of its own.
        if (!business || business.status !== BusinessStatus.ACTIVE || !business.location) {
          return null;
        }

        const withinServiceArea = withinServiceAreaSql(
          { lat: Prisma.sql`${business.location.lat}`, lng: Prisma.sql`${business.location.lng}` },
          { lat: Prisma.raw('n.lat'), lng: Prisma.raw('n.lng') },
          {
            type: Prisma.sql`${business.serviceAreaType}`,
            radiusKm: Prisma.sql`${business.serviceRadiusKm}`,
          },
        );
        const hasMatch = Prisma.sql`EXISTS (
        SELECT 1 FROM need_business_matches m
         WHERE m."needId" = n.id AND m."businessId" = ${business.id}
      )`;

        const candidates = await tx.$queryRaw<
          {
            id: string;
            categoryId: string;
            description: string;
            withinServiceArea: boolean;
            hasMatch: boolean;
          }[]
        >`
        SELECT n.id, n."categoryId", n.description,
               COALESCE(${withinServiceArea}, FALSE) AS "withinServiceArea",
               ${hasMatch} AS "hasMatch"
          FROM needs n
         WHERE n.status::text IN (${Prisma.join(NEED_ACTIVE_STATUSES)})
           AND n."expiresAt" > now()
           AND n."userId" <> ${business.ownerUserId}
           AND (${withinServiceArea} OR ${hasMatch})
         ORDER BY n."createdAt" DESC
         LIMIT ${REMATCH_BUSINESS_MAX_NEEDS}
      `;

        const related = await this.resolveRelatedTerms(
          candidates.map((need) => need.description),
          { strict: true },
        );
        const categoryReach = await this.loadCategoryReach(tx, business.id);
        const offered = await this.findNeedsOfferedBy(
          tx,
          { id: business.id, categoryReach },
          candidates.map((need, i) => ({
            id: need.id,
            categoryId: need.categoryId,
            related: related[i],
          })),
        );

        const toAdd: NeedMatchPair[] = [];
        const toRemove: NeedMatchPair[] = [];

        for (const need of candidates) {
          const matches = need.withinServiceArea && offered.has(need.id);
          const pair = { needId: need.id, businessId: business.id };

          if (matches && !need.hasMatch) {
            toAdd.push(pair);
          } else if (!matches && need.hasMatch) {
            toRemove.push(pair);
          }
        }

        await this.recordMatches(tx, toAdd);
        const removed = await this.removeMatchesWithoutOffer(tx, toRemove);

        // A change to services or name moves related-service matches alone, so a need the
        // business's categories already cover that turns up here was not brought by that change
        // and is not news worth a push. A category change is exactly what brings such needs in,
        // so it pushes them too. `toAdd` follows the candidates, newest first — the order the
        // budget is spent in.
        const categoryById = new Map(candidates.map((need) => [need.id, need.categoryId]));
        const needIdsToNotify = notifyNewMatches
          ? await this.reserveServiceMatchPushes(
              tx,
              business.id,
              toAdd
                .map((pair) => pair.needId)
                .filter(
                  (needId) =>
                    notifyCategoryMatches || !categoryReach.has(categoryById.get(needId) ?? ''),
                ),
            )
          : [];

        return {
          ownerUserId: business.ownerUserId,
          evaluated: candidates.length,
          added: toAdd.length,
          removed: removed.length,
          changedNeedIds: [...toAdd.map((pair) => pair.needId), ...removed],
          needIdsToNotify,
        };
      },
      { ...REMATCH_TRANSACTION_OPTIONS, maxWait },
    );

    if (!result) {
      this.logger.log(`Business ${businessId} is not eligible for matching, skipping rematch`);
      return null;
    }

    this.logger.log(
      `Rematched business ${businessId}: ${result.evaluated} need(s) evaluated, ` +
        `${result.added} match(es) added, ${result.removed} removed, ` +
        `${result.needIdsToNotify.length} push(es) reserved`,
    );

    return {
      businessId,
      ownerUserId: result.ownerUserId,
      needIdsToNotify: result.needIdsToNotify,
      changedNeedIds: result.changedNeedIds,
    };
  }

  /**
   * Writes delivery rows for the newly matched needs this business may still be pushed about,
   * and returns their ids, newest first.
   *
   * Skips a need the business already has a delivery row for, whatever pushed it — being told
   * about one need twice is the thing to avoid. Spends only what is left of the budget in the
   * window, counted from SERVICE_MATCH rows alone: a new need published nearby is not a reason
   * to hold back pushes about the business's new service.
   *
   * Runs inside the rematch transaction, under its lock, so two rematches of the same business
   * cannot both read the same unspent budget. The insert still skips pairs a concurrent
   * need-created dispatch — which does not take the lock — seeded in the meantime, and only the
   * rows actually inserted are returned.
   */
  private async reserveServiceMatchPushes(
    tx: Prisma.TransactionClient,
    businessId: string,
    newlyMatchedNeedIds: string[],
  ): Promise<string[]> {
    if (newlyMatchedNeedIds.length === 0) {
      return [];
    }

    const alreadyDelivered = await tx.needNotificationDelivery.findMany({
      where: { businessId, needId: { in: newlyMatchedNeedIds } },
      select: { needId: true },
    });
    const delivered = new Set(alreadyDelivered.map((row) => row.needId));
    const unpushed = newlyMatchedNeedIds.filter((needId) => !delivered.has(needId));

    if (unpushed.length === 0) {
      return [];
    }

    const spent = await tx.needNotificationDelivery.count({
      where: {
        businessId,
        source: NeedNotificationSource.SERVICE_MATCH,
        attemptedAt: { gte: new Date(Date.now() - SERVICE_MATCH_PUSH_WINDOW_MS) },
      },
    });
    const budget = Math.max(0, SERVICE_MATCH_PUSH_CAP - spent);
    const toReserve = unpushed.slice(0, budget);

    if (toReserve.length < unpushed.length) {
      this.logger.warn(
        `Business ${businessId}: ${unpushed.length} newly matched need(s), push budget allows ` +
          `${toReserve.length} (${spent}/${SERVICE_MATCH_PUSH_CAP} spent in the window); ` +
          `the rest stay in the feed only`,
      );
    }

    if (toReserve.length === 0) {
      return [];
    }

    const reserved = await tx.needNotificationDelivery.createManyAndReturn({
      data: toReserve.map((needId) => ({
        needId,
        businessId,
        source: NeedNotificationSource.SERVICE_MATCH,
      })),
      skipDuplicates: true,
      select: { needId: true },
    });

    // `createManyAndReturn` does not promise any order; restore newest first.
    const inserted = new Set(reserved.map((row) => row.needId));
    return toReserve.filter((needId) => inserted.has(needId));
  }

  /**
   * Re-evaluates every active need against every business, after the matching rules themselves
   * changed: the related-services dictionary or the generic search terms.
   *
   * Walks the needs newest first in chunks, one transaction each, so no single transaction holds
   * the lock for long. A need created while the walk runs was dispatched on the new rules
   * already, so the walk does not have to catch it.
   */
  async rematchActiveNeeds(): Promise<void> {
    let cursor: NeedsCursor | null = null;
    let evaluated = 0;
    let added = 0;
    let removed = 0;

    for (;;) {
      const chunk = await this.rematchNeedsChunk(cursor);

      if (chunk.evaluated === 0) {
        break;
      }

      await this.refreshMatchCounters(chunk.changedNeedIds);

      evaluated += chunk.evaluated;
      added += chunk.added;
      removed += chunk.removed;

      if (!chunk.next) {
        break;
      }

      cursor = chunk.next;
    }

    this.logger.log(
      `Rematched active needs: ${evaluated} need(s) evaluated, ` +
        `${added} match(es) added, ${removed} removed`,
    );
  }

  /** One chunk of `rematchActiveNeeds`, newest first after `cursor`, in its own transaction. */
  private rematchNeedsChunk(cursor: NeedsCursor | null): Promise<RematchChunkResult> {
    return this.prisma.$transaction(async (tx): Promise<RematchChunkResult> => {
      await lockRematches(tx);

      const needs = await tx.need.findMany({
        where: {
          status: { in: NEED_ACTIVE_STATUSES },
          expiresAt: { gt: new Date() },
          ...(cursor && {
            OR: [
              { createdAt: { lt: cursor.createdAt } },
              { createdAt: cursor.createdAt, id: { lt: cursor.id } },
            ],
          }),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: REMATCH_NEEDS_CHUNK_SIZE,
        select: { id: true, createdAt: true, description: true },
      });

      if (needs.length === 0) {
        return { evaluated: 0, added: 0, removed: 0, changedNeedIds: [], next: null };
      }

      const related = await this.resolveRelatedTerms(
        needs.map((need) => need.description),
        { strict: true },
      );

      const desired = await this.findMatchingBusinesses(
        tx,
        needs.map((need, i) => ({ id: need.id, related: related[i] })),
      );
      const existing = await tx.needBusinessMatch.findMany({
        where: { needId: { in: needs.map((need) => need.id) } },
        select: { needId: true, businessId: true },
      });

      const desiredKeys = new Set(desired.map(pairKey));
      const existingKeys = new Set(existing.map(pairKey));

      const toAdd = desired.filter((pair) => !existingKeys.has(pairKey(pair)));
      const toRemove = existing.filter((pair) => !desiredKeys.has(pairKey(pair)));

      await this.recordMatches(tx, toAdd);
      const removedNeedIds = await this.removeMatchesWithoutOffer(tx, toRemove);

      const last = needs[needs.length - 1];

      return {
        evaluated: needs.length,
        added: toAdd.length,
        removed: removedNeedIds.length,
        changedNeedIds: [...new Set([...toAdd.map((pair) => pair.needId), ...removedNeedIds])],
        next:
          needs.length === REMATCH_NEEDS_CHUNK_SIZE
            ? { createdAt: last.createdAt, id: last.id }
            : null,
      };
    }, REMATCH_TRANSACTION_OPTIONS);
  }

  /**
   * Recomputes the match counters of the given needs: how many businesses each need has reached.
   *
   * "Reached" is the admin activity report's `needsReceived`, read from the need's side, so the
   * two cannot disagree about a pair: an exposure row (a match outside the business's primary
   * category, or a need of a primary category it has since left), a delivery row, or the need
   * falling inside the business's service area, per its history, while it was alive in its
   * current primary category (`buildNeedReceivedInCategorySql`). All three are histories, so a
   * business that changes its categories, services or radius afterwards keeps counting — a count
   * of the businesses matching right now dropped every one of them. Only a business that is not
   * ACTIVE any more drops out, as does the need's author, as in the dispatch.
   *
   * Recomputed, never incremented: counting from scratch is idempotent, however many times a
   * pair is matched again. The callers record their matches first, so the exposure rows are
   * there by the time this reads them.
   *
   * `noMatchReason` is cleared only where a business was actually found, and `status` only ever
   * moves `OPEN` -> `MATCHED`: a need someone has already responded to or that has been taken
   * must not be walked backwards by a counter refresh.
   *
   * Never throws: the counters are telemetry, and every caller has already done the work the
   * business is waiting for. Returns whether the refresh went through, for a caller that queues
   * a retry of its own.
   */
  async refreshMatchCounters(needIds: string[]): Promise<boolean> {
    if (needIds.length === 0) {
      return true;
    }

    const ids = Prisma.join(needIds);

    try {
      // A need deleted since the caller picked it is simply absent from the UPDATE. UNION, not
      // UNION ALL: a pair recorded more than one way is still one business.
      await this.prisma.$executeRaw`
        UPDATE needs t
           SET "matchedBusinessCount" = m.match_count,
               "matchRadiusKm"        = m.max_radius,
               "matchedAt"            = now(),
               "noMatchReason"        = CASE
                                          WHEN m.match_count > 0 THEN NULL
                                          ELSE t."noMatchReason"
                                        END,
               status                 = CASE
                                          WHEN t.status = 'OPEN' AND m.match_count > 0
                                            THEN 'MATCHED'::"NeedStatus"
                                          ELSE t.status
                                        END
          FROM (
            SELECT n.id,
                   COUNT(b.id)::int AS match_count,
                   -- REMOTE businesses are left out of the width for the same reason as in the
                   -- need-created dispatch: their stored radius plays no part in matching.
                   MAX(b."serviceRadiusKm") FILTER (WHERE b."serviceAreaType" <> 'REMOTE')
                     AS max_radius
              FROM needs n
              LEFT JOIN (
                     SELECT e."needId", e."businessId"
                       FROM need_business_exposures e
                      WHERE e."needId" IN (${ids})
                     UNION
                     SELECT d."needId", d."businessId"
                       FROM need_notification_deliveries d
                      WHERE d."needId" IN (${ids})
                     UNION
                     SELECT n.id, b.id
                       FROM needs n
                       JOIN businesses b ON b."categoryId" = n."categoryId"
                       LEFT JOIN locations l ON l."businessId" = b.id
                      WHERE n.id IN (${ids})
                        AND ${buildNeedReceivedInCategorySql(COUNTED_BUSINESS)}
                   ) r ON r."needId" = n.id
              LEFT JOIN businesses b
                ON b.id = r."businessId"
               AND b.status = 'ACTIVE'
               AND b."ownerUserId" <> n."userId"
             WHERE n.id IN (${ids})
             GROUP BY n.id
          ) m
         WHERE t.id = m.id
      `;

      return true;
    } catch (error: unknown) {
      this.logger.error(
        `Failed to refresh match counters for ${needIds.length} need(s): ${String(error)}`,
      );
      return false;
    }
  }

  /**
   * Every business each need matches, as pairs. One statement per distinct term list, joined
   * the same way the need-created dispatch matches.
   */
  private async findMatchingBusinesses(
    client: DbClient,
    needs: { id: string; related: NeedRelatedTerms }[],
  ): Promise<NeedMatchPair[]> {
    const groups = new Map<string, { related: NeedRelatedTerms; needIds: string[] }>();

    for (const need of needs) {
      const key = need.related.terms.join('\n');
      const group = groups.get(key) ?? { related: need.related, needIds: [] };
      group.needIds.push(need.id);
      groups.set(key, group);
    }

    const pairs: NeedMatchPair[] = [];

    for (const { related, needIds } of groups.values()) {
      const rows = await client.$queryRaw<NeedMatchPair[]>`
        SELECT n.id AS "needId", b.id AS "businessId"
          FROM needs n
          JOIN businesses b
            ON ${buildNeedBusinessMatchSql(Prisma.raw('n."categoryId"'), related)}
           AND b.status = 'ACTIVE'
           AND b."ownerUserId" <> n."userId"
          JOIN locations l ON l."businessId" = b.id
         WHERE n.id IN (${Prisma.join(needIds)})
           AND ${withinServiceAreaSql(
             { lat: Prisma.raw('l.lat'), lng: Prisma.raw('l.lng') },
             { lat: Prisma.raw('n.lat'), lng: Prisma.raw('n.lng') },
             {
               type: Prisma.raw('b."serviceAreaType"'),
               radiusKm: Prisma.raw('b."serviceRadiusKm"'),
             },
           )}
      `;

      pairs.push(...rows);
    }

    return pairs;
  }

  /**
   * Removes matches a business no longer qualifies for, except where it has offered on the need.
   *
   * An offer is the one tie that keeps a need in the feed: the feed marks it as "your offer",
   * the customer may still pick it, and `resolveNeedAvailability` keeps it available for the
   * same reason. A need the business was only pushed about or opened leaves the feed, and its
   * notification and screen say it no longer matches the business's services.
   *
   * Returns the ids of needs that actually lost a row.
   */
  private async removeMatchesWithoutOffer(
    client: DbClient,
    pairs: NeedMatchPair[],
  ): Promise<string[]> {
    if (pairs.length === 0) {
      return [];
    }

    const rows = await client.$queryRaw<{ needId: string }[]>`
      DELETE FROM need_business_matches m
       USING (VALUES ${Prisma.join(
         pairs.map((pair) => Prisma.sql`(${pair.needId}::text, ${pair.businessId}::text)`),
       )}) AS s("needId", "businessId")
       WHERE m."needId" = s."needId"
         AND m."businessId" = s."businessId"
         AND NOT EXISTS (
           SELECT 1 FROM offers o
            WHERE o."needId" = m."needId" AND o."businessId" = m."businessId"
         )
      RETURNING m."needId"
    `;

    return [...new Set(rows.map((row) => row.needId))];
  }
}
