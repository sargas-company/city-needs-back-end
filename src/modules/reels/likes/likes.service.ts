import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from 'src/prisma/prisma.service';

type ReelCursor = {
  likedAt: string;
  id: string;
};

@Injectable()
export class LikesService {
  constructor(private readonly prisma: PrismaService) {}

  async getLikedReels(userId: string, cursor?: string, limit = 10) {
    const decodedCursor = cursor ? this.decodeCursor(cursor) : null;

    const likes = await this.prisma.reelLike.findMany({
      where: {
        userId,
        reel: {
          status: 'ACTIVE',
          // Likes left on your own reels before self-likes were blocked stay hidden here.
          business: { status: 'ACTIVE', ownerUserId: { not: userId } },
        },
        ...(decodedCursor && {
          OR: [
            { createdAt: { lt: new Date(decodedCursor.likedAt) } },
            {
              createdAt: new Date(decodedCursor.likedAt),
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
            saves: {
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

    const hasNextPage = likes.length > limit;
    const items = hasNextPage ? likes.slice(0, limit) : likes;

    const nextCursor = hasNextPage
      ? this.encodeCursor({
          id: items[items.length - 1].reelId,
          likedAt: items[items.length - 1].createdAt.toISOString(),
        })
      : null;

    return {
      items: items.map((like) => ({
        id: like.reel.id,
        videoUrl: like.reel.video.url,
        thumbnailUrl: like.reel.thumbnailUrl,
        createdAt: like.reel.createdAt,
        likesCount: like.reel.likesCount,
        savesCount: like.reel.savesCount,
        likedByCurrentUser: true,
        savedByCurrentUser: like.reel.saves.length > 0,
        business: {
          id: like.reel.business.id,
          name: like.reel.business.name,
          categoryId: like.reel.business.categoryId,
          ratingAvg: like.reel.business.ratingAvg,
          ratingCount: like.reel.business.ratingCount,
          logoUrl: like.reel.business.logo?.url ?? null,
          address: like.reel.business.address,
          followersCount: like.reel.business._count.followers,
          followedBusiness: like.reel.business.followers.length > 0,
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

  async toggleLike(userId: string, reelId: string) {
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

    const existingLike = await this.prisma.reelLike.findUnique({
      where: { reelId_userId: { reelId, userId } },
    });

    if (existingLike) {
      return this.unlike(userId, reelId);
    }

    // Checked after the toggle-off branch on purpose: an owner can no longer like their own reel,
    // but a like left from before this rule can still be removed.
    if (reel.business.ownerUserId === userId) {
      throw new ForbiddenException('You cannot like your own reel');
    }

    return this.like(userId, reelId);
  }

  private async like(userId: string, reelId: string) {
    try {
      const [, updatedReel] = await this.prisma.$transaction([
        this.prisma.reelLike.create({
          data: { reelId, userId },
        }),
        this.prisma.reel.update({
          where: { id: reelId },
          data: { likesCount: { increment: 1 } },
          select: { likesCount: true },
        }),
      ]);

      return { liked: true, likesCount: updatedReel.likesCount };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return this.unlike(userId, reelId);
      }
      throw error;
    }
  }

  private async unlike(userId: string, reelId: string) {
    const [, updatedReel] = await this.prisma.$transaction([
      this.prisma.reelLike.delete({
        where: { reelId_userId: { reelId, userId } },
      }),
      this.prisma.reel.update({
        where: { id: reelId },
        data: { likesCount: { decrement: 1 } },
        select: { likesCount: true },
      }),
    ]);

    return { liked: false, likesCount: updatedReel.likesCount };
  }
}
