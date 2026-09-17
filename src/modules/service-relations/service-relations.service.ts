import { InjectQueue } from '@nestjs/bullmq';
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ServiceRelationKind } from '@prisma/client';
import { Queue } from 'bullmq';
import { queueActiveNeedsRematch } from 'src/modules/notifications/need-matching.jobs';
import { PrismaService } from 'src/prisma/prisma.service';

import {
  ServiceRelationGroupDto,
  UpdateServiceRelationsDto,
} from './dto/update-service-relations.dto';
import {
  normalizeServiceTerm,
  phraseContainsTerm,
  singularizeServiceTerm,
} from './normalize-service-term';

export interface ServiceRelationGroup {
  sourceTerm: string;
  related: string[];
  supporting: string[];
}

/**
 * How long a loaded dictionary is served before it is re-read. A save through
 * the admin endpoint drops the cache at once on the instance that handled it;
 * the TTL is what bounds staleness on every other instance.
 */
export const SERVICE_RELATIONS_CACHE_TTL_MS = 60_000;

/**
 * Upper bound on terms returned for one search. It protects the plan of the
 * OR-query the terms are expanded into, it is not a business rule.
 */
export const MAX_RELATED_TERMS = 10;

/** kind -> sourceTerm -> relatedTerms (alphabetical). */
type RelationIndex = Record<ServiceRelationKind, Map<string, string[]>>;

interface RelationPair {
  sourceTerm: string;
  relatedTerm: string;
  kind: ServiceRelationKind;
}

/**
 * The terms `groups` relate to `search` — see `getRelatedTerms` for the rules.
 */
function relatedTermsFor(groups: Map<string, string[]>, search: string): string[] {
  const phrase = normalizeServiceTerm(search);

  if (!phrase) {
    return [];
  }

  // Compared in singular form, so "basement renovations" finds a "basement renovation" group.
  const singularPhrase = singularizeServiceTerm(phrase);
  const matchedSources = [...groups.keys()]
    .filter((sourceTerm) =>
      phraseContainsTerm(singularPhrase, singularizeServiceTerm(sourceTerm)),
    )
    .sort((a, b) => b.length - a.length || a.localeCompare(b));

  const terms = new Set<string>();

  for (const sourceTerm of matchedSources) {
    for (const relatedTerm of groups.get(sourceTerm) ?? []) {
      terms.add(relatedTerm);

      if (terms.size === MAX_RELATED_TERMS) {
        return [...terms];
      }
    }
  }

  return [...terms];
}

const emptyIndex = (): RelationIndex => ({
  [ServiceRelationKind.RELATED]: new Map(),
  [ServiceRelationKind.SUPPORTING]: new Map(),
});

// Normalized terms never contain a newline, so it cannot collide inside a key.
const pairKey = (sourceTerm: string, relatedTerm: string) => `${sourceTerm}\n${relatedTerm}`;

@Injectable()
export class ServiceRelationsService {
  private readonly logger = new Logger(ServiceRelationsService.name);

  private cache: { index: RelationIndex; expiresAt: number } | null = null;
  private loading: Promise<RelationIndex> | null = null;
  /**
   * Bumped on every invalidation. A read that started before a save must not
   * put its pre-save snapshot into the cache for a whole TTL.
   */
  private generation = 0;

  constructor(
    private readonly prisma: PrismaService,
    // Only to queue the need rematch a saved dictionary calls for.
    @InjectQueue('notifications')
    private readonly notificationQueue: Queue,
  ) {}

  /**
   * Terms related to what the user typed, for expanding search.
   *
   * A group applies when its `sourceTerm` equals the phrase or occurs in it as
   * whole words — so a single-word source ("basement") matches one token of the
   * phrase and a multi-word one ("basement renovation") matches a run of them.
   * Grammatical number is ignored: "basement renovations" matches too.
   * More specific (longer) sources go first, so they win the cut to
   * `MAX_RELATED_TERMS`.
   *
   * Read on every search keystroke, hence served from an in-memory copy of the
   * whole table. Always resolves to an array, never throws: an empty dictionary
   * and a failed read both just mean "no expansion", and callers treat an empty
   * list as "nothing to add".
   */
  async getRelatedTerms(
    search: string,
    kind: ServiceRelationKind = ServiceRelationKind.RELATED,
  ): Promise<string[]> {
    if (!normalizeServiceTerm(search)) {
      return [];
    }

    return relatedTermsFor((await this.getIndex())[kind], search);
  }

  /**
   * `getRelatedTerms` for background matching that also removes matches: one read of the whole
   * dictionary, answering any number of phrases from it synchronously.
   *
   * Deliberately the opposite of the search path on both counts. It reads the table instead of
   * the cache, because the cache on this instance can trail a save made on another one by a
   * whole TTL, and a rematch run on that copy would undo the save it was queued for. And it
   * throws instead of answering "no terms": to a job that deletes matches the dictionary no
   * longer explains, an unreadable dictionary would look like an empty one.
   */
  async loadRelatedTermsResolver(
    kind: ServiceRelationKind = ServiceRelationKind.RELATED,
  ): Promise<(search: string) => string[]> {
    const groups = (await this.readIndex())[kind];

    return (search) => relatedTermsFor(groups, search);
  }

  /**
   * The dictionary for the admin editor, read straight from the database.
   * Unlike the search path this one does throw: answering with an empty list
   * on a failed read would let the editor save that empty list over real data.
   */
  async getGroups(): Promise<ServiceRelationGroup[]> {
    const rows = await this.prisma.serviceRelation.findMany({
      select: { sourceTerm: true, relatedTerm: true, kind: true },
      orderBy: [{ sourceTerm: 'asc' }, { relatedTerm: 'asc' }],
    });

    const groups = new Map<string, ServiceRelationGroup>();

    for (const row of rows) {
      let group = groups.get(row.sourceTerm);

      if (!group) {
        group = { sourceTerm: row.sourceTerm, related: [], supporting: [] };
        groups.set(row.sourceTerm, group);
      }

      (row.kind === ServiceRelationKind.RELATED ? group.related : group.supporting).push(
        row.relatedTerm,
      );
    }

    return [...groups.values()];
  }

  /**
   * Replaces the whole dictionary in one transaction. Rows are diffed against
   * what is stored instead of wiping the table, so pairs that survive the edit
   * keep their `createdAt`.
   */
  async replaceAll(dto: UpdateServiceRelationsDto): Promise<ServiceRelationGroup[]> {
    const pairs = this.parseGroups(dto.groups);

    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.serviceRelation.findMany({
        select: { id: true, sourceTerm: true, relatedTerm: true, kind: true },
      });

      const toDelete: string[] = [];
      const toRelated: string[] = [];
      const toSupporting: string[] = [];
      const kept = new Set<string>();

      for (const row of existing) {
        const key = pairKey(row.sourceTerm, row.relatedTerm);
        const next = pairs.get(key);

        if (!next) {
          toDelete.push(row.id);
          continue;
        }

        kept.add(key);

        if (next.kind !== row.kind) {
          (next.kind === ServiceRelationKind.RELATED ? toRelated : toSupporting).push(row.id);
        }
      }

      const toCreate = [...pairs].filter(([key]) => !kept.has(key)).map(([, pair]) => pair);

      if (toDelete.length) {
        await tx.serviceRelation.deleteMany({ where: { id: { in: toDelete } } });
      }

      if (toRelated.length) {
        await tx.serviceRelation.updateMany({
          where: { id: { in: toRelated } },
          data: { kind: ServiceRelationKind.RELATED },
        });
      }

      if (toSupporting.length) {
        await tx.serviceRelation.updateMany({
          where: { id: { in: toSupporting } },
          data: { kind: ServiceRelationKind.SUPPORTING },
        });
      }

      if (toCreate.length) {
        // A concurrent save may have inserted the same pair a moment earlier.
        await tx.serviceRelation.createMany({ data: toCreate, skipDuplicates: true });
      }
    });

    this.invalidateCache();

    // Related terms decide which businesses active needs match, so their matches are
    // re-evaluated against the dictionary as saved.
    await queueActiveNeedsRematch(this.notificationQueue, this.logger);

    return this.getGroups();
  }

  /**
   * Normalizes the editor payload into unique (sourceTerm, relatedTerm) pairs.
   *
   * Lossless cleanups happen silently, like in the search-terms editor: terms
   * are normalized, groups whose source normalizes to the same text are merged,
   * duplicates and terms equal to their own source are dropped, and a group
   * left without terms simply is not stored. The one ambiguous case — the same
   * term both related and supporting for one source — is rejected, because
   * picking a side silently would change what search shows.
   */
  private parseGroups(groups: ServiceRelationGroupDto[]): Map<string, RelationPair> {
    const pairs = new Map<string, RelationPair>();

    for (const group of groups) {
      const sourceTerm = normalizeServiceTerm(group.sourceTerm);

      if (!sourceTerm) {
        continue;
      }

      const byKind = [
        [ServiceRelationKind.RELATED, group.related],
        [ServiceRelationKind.SUPPORTING, group.supporting],
      ] as const;

      for (const [kind, rawTerms] of byKind) {
        for (const rawTerm of rawTerms) {
          const relatedTerm = normalizeServiceTerm(rawTerm);

          if (!relatedTerm || relatedTerm === sourceTerm) {
            continue;
          }

          const key = pairKey(sourceTerm, relatedTerm);
          const stored = pairs.get(key);

          if (stored && stored.kind !== kind) {
            throw new BadRequestException(
              `"${relatedTerm}" is listed as both related and supporting for "${sourceTerm}"`,
            );
          }

          pairs.set(key, { sourceTerm, relatedTerm, kind });
        }
      }
    }

    return pairs;
  }

  private invalidateCache() {
    this.generation += 1;
    this.cache = null;
    this.loading = null;
  }

  /**
   * Serves the cached index, sharing one in-flight read between concurrent
   * requests. A failed read is logged and answered with an empty index, but not
   * cached, so the next request tries the database again.
   */
  private getIndex(): Promise<RelationIndex> {
    if (this.cache && this.cache.expiresAt > Date.now()) {
      return Promise.resolve(this.cache.index);
    }

    if (!this.loading) {
      const generation = this.generation;

      const loading = this.readIndex()
        .then((index) => {
          if (generation === this.generation) {
            this.cache = { index, expiresAt: Date.now() + SERVICE_RELATIONS_CACHE_TTL_MS };
          }

          return index;
        })
        .catch((error: unknown) => {
          this.logger.error(
            `Failed to read service relations: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );

          return emptyIndex();
        })
        .finally(() => {
          if (this.loading === loading) {
            this.loading = null;
          }
        });

      this.loading = loading;
    }

    return this.loading;
  }

  private async readIndex(): Promise<RelationIndex> {
    const rows = await this.prisma.serviceRelation.findMany({
      select: { sourceTerm: true, relatedTerm: true, kind: true },
      orderBy: [{ sourceTerm: 'asc' }, { relatedTerm: 'asc' }],
    });

    const index = emptyIndex();

    for (const row of rows) {
      const groups = index[row.kind];
      const terms = groups.get(row.sourceTerm);

      if (terms) {
        terms.push(row.relatedTerm);
      } else {
        groups.set(row.sourceTerm, [row.relatedTerm]);
      }
    }

    return index;
  }
}
