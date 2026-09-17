import { BadRequestException } from '@nestjs/common';
import { ServiceRelationKind } from '@prisma/client';
import { Queue } from 'bullmq';

import { NEED_REMATCH_ACTIVE_NEEDS_JOB } from '../../src/modules/notifications/need-matching.jobs';
import {
  MAX_RELATED_TERMS,
  SERVICE_RELATIONS_CACHE_TTL_MS,
  ServiceRelationsService,
} from '../../src/modules/service-relations/service-relations.service';
import { PrismaService } from '../../src/prisma/prisma.service';

const { RELATED, SUPPORTING } = ServiceRelationKind;

interface Row {
  id: string;
  sourceTerm: string;
  relatedTerm: string;
  kind: ServiceRelationKind;
}

let nextId = 0;
const row = (
  sourceTerm: string,
  relatedTerm: string,
  kind: ServiceRelationKind = RELATED,
): Row => ({
  id: `row-${++nextId}`,
  sourceTerm,
  relatedTerm,
  kind,
});

/** Sorts like the `orderBy: [sourceTerm, relatedTerm]` the service asks for. */
const sorted = (rows: Row[]) =>
  [...rows].sort(
    (a, b) =>
      a.sourceTerm.localeCompare(b.sourceTerm) || a.relatedTerm.localeCompare(b.relatedTerm),
  );

const makePrisma = (rows: Row[] = []) => {
  const serviceRelation = {
    findMany: jest.fn().mockImplementation(() => Promise.resolve(sorted(rows))),
    deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    createMany: jest.fn().mockResolvedValue({ count: 0 }),
  };
  // The transaction callback receives the same mock, so writes made through `tx` are visible.
  const $transaction = jest.fn((cb: (tx: { serviceRelation: typeof serviceRelation }) => unknown) =>
    cb({ serviceRelation }),
  );

  return { serviceRelation, $transaction };
};

const makeService = (
  prisma: ReturnType<typeof makePrisma>,
  queue: { add: jest.Mock } = { add: jest.fn().mockResolvedValue({}) },
) => new ServiceRelationsService(prisma as unknown as PrismaService, queue as unknown as Queue);

describe('ServiceRelationsService', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  describe('getRelatedTerms', () => {
    it('matches a source equal to the phrase, ignoring case and punctuation', async () => {
      const service = makeService(
        makePrisma([row('basement renovation', 'drywall'), row('basement renovation', 'framing')]),
      );

      await expect(service.getRelatedTerms('  Basement-Renovation! ')).resolves.toEqual([
        'drywall',
        'framing',
      ]);
    });

    it('matches sources that occur in the phrase as whole words only', async () => {
      const service = makeService(
        makePrisma([
          row('basement', 'waterproofing'),
          row('base', 'should-not-match'),
          row('renovation', 'general contractor'),
        ]),
      );

      await expect(service.getRelatedTerms('old basement renovation')).resolves.toEqual([
        'general contractor',
        'waterproofing',
      ]);
    });

    it('ignores grammatical number on both sides of the comparison', async () => {
      const service = makeService(
        makePrisma([row('basement renovation', 'drywall'), row('roof repairs', 'gutters')]),
      );

      await expect(service.getRelatedTerms('Basement Renovations')).resolves.toEqual(['drywall']);
      await expect(service.getRelatedTerms('companies doing roof repair')).resolves.toEqual([
        'gutters',
      ]);
    });

    it('leaves uncountable words intact instead of cutting their trailing s', async () => {
      const service = makeService(
        makePrisma([row('glass', 'glazier'), row('new', 'should-not-match')]),
      );

      await expect(service.getRelatedTerms('glass repair')).resolves.toEqual(['glazier']);
      await expect(service.getRelatedTerms('news')).resolves.toEqual([]);
    });

    it('puts terms of more specific sources first and deduplicates', async () => {
      const service = makeService(
        makePrisma([
          row('basement', 'drywall'),
          row('basement', 'waterproofing'),
          row('basement renovation', 'drywall'),
          row('basement renovation', 'framing'),
        ]),
      );

      await expect(service.getRelatedTerms('basement renovation')).resolves.toEqual([
        'drywall',
        'framing',
        'waterproofing',
      ]);
    });

    it(`returns at most ${MAX_RELATED_TERMS} terms, keeping the most specific ones`, async () => {
      const generic = Array.from({ length: 8 }, (_, i) => row('basement', `generic ${i}`));
      const specific = Array.from({ length: 8 }, (_, i) =>
        row('basement renovation', `specific ${i}`),
      );
      const service = makeService(makePrisma([...generic, ...specific]));

      const terms = await service.getRelatedTerms('basement renovation');

      expect(terms).toHaveLength(MAX_RELATED_TERMS);
      expect(terms.slice(0, 8)).toEqual(specific.map((r) => r.relatedTerm));
    });

    it('keeps related and supporting terms apart', async () => {
      const service = makeService(
        makePrisma([
          row('basement renovation', 'drywall', RELATED),
          row('basement renovation', 'electrician', SUPPORTING),
        ]),
      );

      await expect(service.getRelatedTerms('basement renovation')).resolves.toEqual(['drywall']);
      await expect(service.getRelatedTerms('basement renovation', SUPPORTING)).resolves.toEqual([
        'electrician',
      ]);
    });

    it('returns nothing for a phrase without matchable words, without reading the table', async () => {
      const prisma = makePrisma([row('basement', 'drywall')]);
      const service = makeService(prisma);

      await expect(service.getRelatedTerms('a b ?')).resolves.toEqual([]);
      expect(prisma.serviceRelation.findMany).not.toHaveBeenCalled();
    });

    it('serves repeated searches from the cache until the TTL expires', async () => {
      jest.useFakeTimers();
      const rows = [row('basement', 'drywall')];
      const prisma = makePrisma(rows);
      const service = makeService(prisma);

      await service.getRelatedTerms('basement');
      rows.push(row('basement', 'framing'));

      await expect(service.getRelatedTerms('basement')).resolves.toEqual(['drywall']);
      expect(prisma.serviceRelation.findMany).toHaveBeenCalledTimes(1);

      jest.advanceTimersByTime(SERVICE_RELATIONS_CACHE_TTL_MS + 1);

      await expect(service.getRelatedTerms('basement')).resolves.toEqual(['drywall', 'framing']);
      expect(prisma.serviceRelation.findMany).toHaveBeenCalledTimes(2);
    });

    it('shares one database read between concurrent searches', async () => {
      const prisma = makePrisma([row('basement', 'drywall')]);
      const service = makeService(prisma);

      await Promise.all([service.getRelatedTerms('basement'), service.getRelatedTerms('basement')]);

      expect(prisma.serviceRelation.findMany).toHaveBeenCalledTimes(1);
    });

    it('degrades to no terms on a failed read and retries on the next search', async () => {
      const prisma = makePrisma([row('basement', 'drywall')]);
      prisma.serviceRelation.findMany.mockRejectedValueOnce(new Error('connection lost'));
      const service = makeService(prisma);

      await expect(service.getRelatedTerms('basement')).resolves.toEqual([]);
      await expect(service.getRelatedTerms('basement')).resolves.toEqual(['drywall']);
    });
  });

  describe('loadRelatedTermsResolver', () => {
    it('reads the table on every load instead of serving the search cache', async () => {
      const rows = [row('basement', 'drywall')];
      const prisma = makePrisma(rows);
      const service = makeService(prisma);

      await service.getRelatedTerms('basement');
      // A save committed by another instance: this instance's cache has not heard of it.
      rows.push(row('basement', 'framing'));

      const resolve = await service.loadRelatedTermsResolver();

      expect(resolve('old basement')).toEqual(['drywall', 'framing']);
      await expect(service.getRelatedTerms('basement')).resolves.toEqual(['drywall']);
    });

    it('applies the same rules as getRelatedTerms', async () => {
      const service = makeService(
        makePrisma([
          row('basement', 'waterproofing'),
          row('basement renovation', 'drywall'),
          row('basement renovation', 'electrician', SUPPORTING),
        ]),
      );

      const resolve = await service.loadRelatedTermsResolver();

      expect(resolve('Basement renovation, please')).toEqual(['drywall', 'waterproofing']);
      expect(resolve('base')).toEqual([]);
      expect(resolve('')).toEqual([]);
    });

    it('throws on a failed read, so a rematch never mistakes it for an empty dictionary', async () => {
      const prisma = makePrisma();
      prisma.serviceRelation.findMany.mockRejectedValueOnce(new Error('db down'));

      await expect(makeService(prisma).loadRelatedTermsResolver()).rejects.toThrow('db down');
    });
  });

  describe('getGroups', () => {
    it('groups rows by source with related and supporting terms apart', async () => {
      const service = makeService(
        makePrisma([
          row('roof repair', 'roofer'),
          row('basement renovation', 'framing'),
          row('basement renovation', 'electrician', SUPPORTING),
          row('basement renovation', 'drywall'),
        ]),
      );

      await expect(service.getGroups()).resolves.toEqual([
        {
          sourceTerm: 'basement renovation',
          related: ['drywall', 'framing'],
          supporting: ['electrician'],
        },
        { sourceTerm: 'roof repair', related: ['roofer'], supporting: [] },
      ]);
    });

    it('propagates a failed read instead of answering with an empty dictionary', async () => {
      const prisma = makePrisma();
      prisma.serviceRelation.findMany.mockRejectedValueOnce(new Error('connection lost'));

      await expect(makeService(prisma).getGroups()).rejects.toThrow('connection lost');
    });
  });

  describe('replaceAll', () => {
    it('diffs against stored rows: deletes, re-kinds and creates only what changed', async () => {
      const kept = row('basement renovation', 'drywall');
      const removed = row('basement renovation', 'framing');
      const rekinded = row('basement renovation', 'electrician', RELATED);
      const prisma = makePrisma([kept, removed, rekinded]);

      await makeService(prisma).replaceAll({
        groups: [
          {
            sourceTerm: 'Basement Renovation',
            related: ['Drywall', 'general contractor'],
            supporting: ['electrician'],
          },
        ],
      });

      const { serviceRelation } = prisma;
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(serviceRelation.deleteMany).toHaveBeenCalledWith({
        where: { id: { in: [removed.id] } },
      });
      expect(serviceRelation.updateMany).toHaveBeenCalledTimes(1);
      expect(serviceRelation.updateMany).toHaveBeenCalledWith({
        where: { id: { in: [rekinded.id] } },
        data: { kind: SUPPORTING },
      });
      expect(serviceRelation.createMany).toHaveBeenCalledWith({
        data: [
          { sourceTerm: 'basement renovation', relatedTerm: 'general contractor', kind: RELATED },
        ],
        skipDuplicates: true,
      });
    });

    it('normalizes, merges groups and drops empty or self-referencing terms', async () => {
      const prisma = makePrisma();

      await makeService(prisma).replaceAll({
        groups: [
          { sourceTerm: 'Basement  Renovation', related: ['drywall', 'DRYWALL'], supporting: [] },
          {
            sourceTerm: 'basement-renovation',
            related: ['framing', 'basement renovation', ' ', 'a b'],
            supporting: [],
          },
          { sourceTerm: '??', related: ['orphan'], supporting: [] },
        ],
      });

      expect(prisma.serviceRelation.deleteMany).not.toHaveBeenCalled();
      expect(prisma.serviceRelation.createMany).toHaveBeenCalledWith({
        data: [
          { sourceTerm: 'basement renovation', relatedTerm: 'drywall', kind: RELATED },
          { sourceTerm: 'basement renovation', relatedTerm: 'framing', kind: RELATED },
        ],
        skipDuplicates: true,
      });
    });

    it('clears the dictionary when given no groups', async () => {
      const stored = row('basement', 'drywall');
      const prisma = makePrisma([stored]);

      await makeService(prisma).replaceAll({ groups: [] });

      expect(prisma.serviceRelation.deleteMany).toHaveBeenCalledWith({
        where: { id: { in: [stored.id] } },
      });
      expect(prisma.serviceRelation.createMany).not.toHaveBeenCalled();
    });

    it('rejects a term listed both as related and as supporting for one source', async () => {
      const prisma = makePrisma();

      await expect(
        makeService(prisma).replaceAll({
          groups: [
            { sourceTerm: 'basement', related: ['Electrician'], supporting: ['electrician'] },
          ],
        }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('drops the search cache so the next search sees the saved dictionary', async () => {
      const rows = [row('basement', 'drywall')];
      const prisma = makePrisma(rows);
      const service = makeService(prisma);

      await expect(service.getRelatedTerms('basement')).resolves.toEqual(['drywall']);

      // Emulates the commit: the mocked write calls do not touch `rows` themselves.
      prisma.serviceRelation.createMany.mockImplementation(() => {
        rows.push(row('basement', 'framing'));
        return Promise.resolve({ count: 1 });
      });
      await service.replaceAll({
        groups: [{ sourceTerm: 'basement', related: ['drywall', 'framing'], supporting: [] }],
      });

      await expect(service.getRelatedTerms('basement')).resolves.toEqual(['drywall', 'framing']);
    });

    it('does not let a read that started before a save repopulate the cache with old data', async () => {
      const rows = [row('basement', 'drywall')];
      const prisma = makePrisma(rows);
      const service = makeService(prisma);

      let releaseStaleRead!: () => void;
      prisma.serviceRelation.findMany.mockImplementationOnce(() => {
        const snapshot = sorted(rows);
        return new Promise((resolve) => {
          releaseStaleRead = () => resolve(snapshot);
        });
      });

      const staleSearch = service.getRelatedTerms('basement');

      rows.push(row('basement', 'framing'));
      await service.replaceAll({
        groups: [{ sourceTerm: 'basement', related: ['drywall', 'framing'], supporting: [] }],
      });

      releaseStaleRead();
      await expect(staleSearch).resolves.toEqual(['drywall']);

      await expect(service.getRelatedTerms('basement')).resolves.toEqual(['drywall', 'framing']);
    });

    it('queues a rematch of active needs once the dictionary is saved', async () => {
      const prisma = makePrisma();
      const queue = { add: jest.fn().mockResolvedValue({}) };

      await makeService(prisma, queue).replaceAll({
        groups: [{ sourceTerm: 'basement', related: ['drywall'], supporting: [] }],
      });

      expect(queue.add).toHaveBeenCalledWith(NEED_REMATCH_ACTIVE_NEEDS_JOB, {}, expect.anything());
      expect(prisma.$transaction.mock.invocationCallOrder[0]).toBeLessThan(
        queue.add.mock.invocationCallOrder[0],
      );
    });

    it('still saves when the rematch cannot be queued', async () => {
      const queue = { add: jest.fn().mockRejectedValue(new Error('redis down')) };

      await expect(makeService(makePrisma(), queue).replaceAll({ groups: [] })).resolves.toEqual(
        [],
      );
    });

    it('queues nothing for a save that is rejected', async () => {
      const queue = { add: jest.fn() };

      await expect(
        makeService(makePrisma(), queue).replaceAll({
          groups: [{ sourceTerm: 'basement', related: ['tiler'], supporting: ['tiler'] }],
        }),
      ).rejects.toThrow(BadRequestException);
      expect(queue.add).not.toHaveBeenCalled();
    });
  });
});
