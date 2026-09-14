import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from 'src/prisma/prisma.service';

type ReelCursor = {
  savedAt: string;
  id: string;
};

@Injectable()
export class SavesService {
  constructor(private readonly prisma: PrismaService) {}

  async getSavedReels(userId: string, cursor?: string, limit = 10) {
    const decodedCursor = cursor ? this.decodeCursor(cursor) : null;

    const saves = await this.prisma.reelSave.findMany({
      where: {
        userId,
        reel: {
          status: 'ACTIVE',
          // Saves left on your own reels before self-saves were blocked stay hidden here.
          business: { status: 'ACTIVE', ownerUserId: { not: userId } },
        },
        ...(decodedCursor && {
          OR: [
            { createdAt: { lt: new Date(decodedCursor.savedAt) } },
            {
              createdAt: new Date(decodedCursor.savedAt),
              reelId: { lt: decodedCursor.id },
            },
          ],
        }),
      },
      take: limit + 1,
      orderBy: [{ createdAt: 'desc' }, { reelId: 'desc' }],
      include: {
        reel: {
          include: {
            video: { select: { url: true } },
            likes: {
              where: { userId },
              select: { id: true },
              take: 1,
            },
            business: {
              select: {
                id: true,
                name: true,
                categoryId: true,
                ratingAvg: true,
                ratingCount: true,
                logo: { select: { url: true } },
                address: {
                  select: {
                    countryCode: true,
                    city: true,
                    state: true,
                    addressLine1: true,
                    addressLine2: true,
                    zip: true,
                  },
                },
                _count: { select: { followers: true } },
                followers: {
                  where: { userId },
                  select: { id: true },
                  take: 1,
                },
              },
            },
          },
        },
      },
    });

    const hasNextPage = saves.length > limit;
    const items = hasNextPage ? saves.slice(0, limit) : saves;

    const nextCursor = hasNextPage
      ? this.encodeCursor({
          id: items[items.length - 1].reelId,
          savedAt: items[items.length - 1].createdAt.toISOString(),
        })
      : null;

    return {
      items: items.map((save) => ({
        id: save.reel.id,
        videoUrl: save.reel.video.url,
        thumbnailUrl: save.reel.thumbnailUrl,
        createdAt: save.reel.createdAt,
        likesCount: save.reel.likesCount,
        savesCount: save.reel.savesCount,
        likedByCurrentUser: save.reel.likes.length > 0,
        savedByCurrentUser: true,
        business: {
          id: save.reel.business.id,
          name: save.reel.business.name,
          categoryId: save.reel.business.categoryId,
          ratingAvg: save.reel.business.ratingAvg,
          ratingCount: save.reel.business.ratingCount,
          logoUrl: save.reel.business.logo?.url ?? null,
          address: save.reel.business.address,
          followersCount: save.reel.business._count.followers,
          followedBusiness: save.reel.business.followers.length > 0,
        },
      })),
      nextCursor,
      hasNextPage,
    };
  }

  private encodeCursor(cursor: ReelCursor): string {
    return Buffer.from(JSON.stringify(cursor)).toString('base64url');
  }

  private decodeCursor(cursor: string): ReelCursor {
    return JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  }

  async toggleSave(userId: string, reelId: string) {
    const reel = await this.prisma.reel.findUnique({
      where: { id: reelId },
      include: { business: { select: { status: true, ownerUserId: true } } },
    });

    if (!reel) {
      throw new NotFoundException('Reel not found');
    }

    if (reel.processingStatus !== 'READY') {
      throw new BadRequestException('Reel is not available');
    }

    if (reel.business.status !== 'ACTIVE') {
      throw new BadRequestException('Business is not active');
    }

    const existingSave = await this.prisma.reelSave.findUnique({
      where: { reelId_userId: { reelId, userId } },
    });

    if (existingSave) {
      return this.unsave(userId, reelId);
    }

    // Checked after the toggle-off branch on purpose: an owner can no longer save their own reel,
    // but a save left from before this rule can still be removed.
    if (reel.business.ownerUserId === userId) {
      throw new ForbiddenException('You cannot save your own reel');
    }

    return this.save(userId, reelId);
  }

  private async save(userId: string, reelId: string) {
    try {
      const [, updatedReel] = await this.prisma.$transaction([
        this.prisma.reelSave.create({
          data: { reelId, userId },
        }),
        this.prisma.reel.update({
          where: { id: reelId },
          data: { savesCount: { increment: 1 } },
          select: { savesCount: true },
        }),
      ]);

      return { saved: true, savesCount: updatedReel.savesCount };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return this.unsave(userId, reelId);
      }
      throw error;
    }
  }

  private async unsave(userId: string, reelId: string) {
    const [, updatedReel] = await this.prisma.$transaction([
      this.prisma.reelSave.delete({
        where: { reelId_userId: { reelId, userId } },
      }),
      this.prisma.reel.update({
        where: { id: reelId },
        data: { savesCount: { decrement: 1 } },
        select: { savesCount: true },
      }),
    ]);

    return { saved: false, savesCount: updatedReel.savesCount };
  }
}
