import { ForbiddenException } from '@nestjs/common';

import { NormalizedBusinessesQuery } from '../../src/modules/business/public/query/normalize-businesses-query';
import { buildBaseBusinessFiltersSql } from '../../src/modules/business/public/sql/fragments/base-business-filters.sql';
import { CategoriesService } from '../../src/modules/categories/categories.service';
import { LikesService } from '../../src/modules/reels/likes/likes.service';
import { ReelsPublicService } from '../../src/modules/reels/public/reels-public.service';
import { SavesService } from '../../src/modules/reels/saves/saves.service';
import { PrismaService } from '../../src/prisma/prisma.service';

/**
 * A business owner — in either account mode — never meets their own business as a customer would:
 * not in search, not in the reels feed, and cannot like or save their own reels. The rule is by
 * ownership, like `createOffer` and the needs marketplace.
 */
describe('Own business is excluded', () => {
  const OWNER_ID = 'owner-1';

  describe('business search filters', () => {
    const query = { limit: 20 } as NormalizedBusinessesQuery;

    it('should exclude businesses owned by the caller', () => {
      const sql = buildBaseBusinessFiltersSql({ ...query, userId: OWNER_ID });

      expect(sql.sql).toContain('b."ownerUserId" <> ?');
      expect(sql.values).toContain(OWNER_ID);
    });

    it('should not filter anything for an anonymous caller', () => {
      const sql = buildBaseBusinessFiltersSql(query);

      expect(sql.sql).not.toContain('ownerUserId');
    });
  });

  describe('reels feed', () => {
    const build = () => {
      const findMany = jest.fn().mockResolvedValue([]);
      const findUnique = jest.fn().mockResolvedValue(null);
      const service = new ReelsPublicService(
        { reel: { findMany, findUnique } } as unknown as PrismaService,
        { getCategoryIdsWithDescendants: jest.fn() } as unknown as CategoriesService,
      );
      return { service, findMany, findUnique };
    };

    it('should leave the caller’s own reels out of the feed', async () => {
      const { service, findMany } = build();

      await service.getReels({}, OWNER_ID);

      expect(findMany.mock.calls[0][0].where.business).toMatchObject({
        status: 'ACTIVE',
        ownerUserId: { not: OWNER_ID },
      });
    });

    it('should show every reel to an anonymous viewer', async () => {
      const { service, findMany } = build();

      await service.getReels({}, null);

      expect(findMany.mock.calls[0][0].where.business).not.toHaveProperty('ownerUserId');
    });

    it('should treat the caller’s own reel as not found when opened by id', async () => {
      const { service, findUnique } = build();

      await expect(service.getReelById('reel-1', OWNER_ID)).rejects.toThrow('Reel not found');
      expect(findUnique.mock.calls[0][0].where.business).toMatchObject({
        ownerUserId: { not: OWNER_ID },
      });
    });
  });

  describe.each([
    {
      name: 'likes',
      make: (prisma: PrismaService) => new LikesService(prisma),
      toggle: (s: LikesService | SavesService, reelId: string) =>
        (s as LikesService).toggleLike(OWNER_ID, reelId),
      list: (s: LikesService | SavesService) => (s as LikesService).getLikedReels(OWNER_ID),
      relation: 'reelLike',
      message: 'You cannot like your own reel',
    },
    {
      name: 'saves',
      make: (prisma: PrismaService) => new SavesService(prisma),
      toggle: (s: LikesService | SavesService, reelId: string) =>
        (s as SavesService).toggleSave(OWNER_ID, reelId),
      list: (s: LikesService | SavesService) => (s as SavesService).getSavedReels(OWNER_ID),
      relation: 'reelSave',
      message: 'You cannot save your own reel',
    },
  ])('reel $name', ({ make, toggle, list, relation, message }) => {
    const OWN_REEL = {
      id: 'reel-1',
      processingStatus: 'READY',
      business: { status: 'ACTIVE', ownerUserId: OWNER_ID },
    };

    const build = (existing: unknown) => {
      const record = {
        findUnique: jest.fn().mockResolvedValue(existing),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn(),
        delete: jest.fn(),
      };
      const reelUpdate = jest.fn().mockResolvedValue({ likesCount: 0, savesCount: 0 });
      const prisma = {
        reel: { findUnique: jest.fn().mockResolvedValue(OWN_REEL), update: reelUpdate },
        [relation]: record,
        $transaction: jest.fn((ops: unknown[]) => Promise.all(ops)),
      } as unknown as PrismaService;

      return { service: make(prisma), record };
    };

    it('should refuse to add one to the caller’s own reel', async () => {
      const { service, record } = build(null);

      await expect(toggle(service, 'reel-1')).rejects.toThrow(ForbiddenException);
      await expect(toggle(service, 'reel-1')).rejects.toThrow(message);
      expect(record.create).not.toHaveBeenCalled();
    });

    // One left over from before the rule must still be removable, or it would be stuck forever.
    it('should still let the caller remove an existing one from their own reel', async () => {
      const { service, record } = build({ id: 'existing' });

      await expect(toggle(service, 'reel-1')).resolves.toMatchObject({});
      expect(record.delete).toHaveBeenCalled();
    });

    it('should hide the caller’s own reels from their list', async () => {
      const { service, record } = build(null);

      await list(service);

      expect(record.findMany.mock.calls[0][0].where.reel.business).toMatchObject({
        status: 'ACTIVE',
        ownerUserId: { not: OWNER_ID },
      });
    });
  });
});
