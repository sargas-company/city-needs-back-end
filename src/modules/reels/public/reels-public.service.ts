// src/modules/reels/public/reels-public.service.ts

import { Injectable, NotFoundException } from '@nestjs/common';
import { BusinessVerificationStatus, Prisma } from '@prisma/client';

import { GetReelsQueryDto } from './dto/get-reels-query.dto';
import { PrismaService } from '../../../prisma/prisma.service';
import { CategoriesService } from '../../categories/categories.service';

type ReelCursor = {
  createdAt: string;
  id: string;
};

@Injectable()
export class ReelsPublicService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly categories: CategoriesService,
  ) {}

  async getReelById(reelId: string, currentUserId: string | null) {
    // if reelId null, just skip fetching likes, saves, and followers and return false
    const reel = await this.prisma.reel.findUnique({
      where: {
        id: reelId,
        status: 'ACTIVE',
        // Your own reel is not something to watch, like or save as a viewer — it reads as not found,
        // same as in the feed. The owner manages it through `/business/me/reel` instead.
        business: { status: 'ACTIVE', ...this.excludeOwnBusiness(currentUserId) },
      },
      include: {
        video: {
          select: { url: true },
        },
        ...(currentUserId && {
          likes: {
            where: { userId: currentUserId },
            select: { id: true },
            take: 1,
          },
          saves: {
            where: { userId: currentUserId },
            select: { id: true },
            take: 1,
          },
        }),
        business: {
          select: {
            id: true,
            name: true,
            description: true,
            price: true,
            serviceOnSite: true,
            serviceInStudio: true,
            categoryId: true,
            ratingAvg: true,
            ratingCount: true,
            phone: true,
            logo: {
              select: { url: true },
            },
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
            _count: {
              select: { followers: true },
            },
            verifications: {
              where: { status: BusinessVerificationStatus.APPROVED },
              select: { id: true },
              take: 1,
            },
            ...(currentUserId && {
              followers: {
                where: { userId: currentUserId },
                select: { id: true },
                take: 1,
              },
            }),
          },
        },
      },
    });

    if (!reel) {
      throw new NotFoundException('Reel not found');
    }

    return {
      id: reel.id,
      videoUrl: reel.video.url,
      thumbnailUrl: reel.thumbnailUrl,
      createdAt: reel.createdAt,
      likesCount: reel.likesCount,
      savesCount: reel.savesCount,
      likedByCurrentUser: currentUserId && reel.likes?.length > 0,
      savedByCurrentUser: currentUserId && reel.saves?.length > 0,
      business: {
        id: reel.business.id,
        name: reel.business.name,
        description: reel.business.description,
        price: reel.business.price,
        serviceOnSite: reel.business.serviceOnSite,
        serviceInStudio: reel.business.serviceInStudio,
        categoryId: reel.business.categoryId,
        ratingAvg: reel.business.ratingAvg,
        ratingCount: reel.business.ratingCount,
        phone: reel.business.phone,
        logoUrl: reel.business.logo?.url ?? null,
        address: reel.business.address,
        followersCount: reel.business._count.followers,
        followedBusiness: currentUserId && reel.business.followers?.length > 0,
        isVerified: reel.business.verifications.length > 0,
      },
    };
  }

  async getReels(query: GetReelsQueryDto, currentUserId: string | null) {
    const limit = query.limit ?? 10;
    const cursor = query.cursor ? this.decodeCursor(query.cursor) : null;
    const categoryIds = query.categoryId
      ? await this.categories.getCategoryIdsWithDescendants(query.categoryId)
      : null;

    const where: Prisma.ReelWhereInput = {
      status: 'ACTIVE',
      business: {
        status: 'ACTIVE',
        ...this.excludeOwnBusiness(currentUserId),
        // Any of the business's categories, and a section chip covers its subcategories.
        // `some` is a semi-join, so a business in two matching subcategories is not duplicated.
        ...(categoryIds && {
          businessCategories: { some: { categoryId: { in: categoryIds } } },
        }),
        ...(query.search && {
          name: { contains: query.search, mode: 'insensitive' },
        }),
      },
      ...(cursor && {
        OR: [
          {
            createdAt: { lt: new Date(cursor.createdAt) },
          },
          {
            createdAt: new Date(cursor.createdAt),
            id: { lt: cursor.id },
          },
        ],
      }),
    };
    // if reelId null, just skip fetching likes, saves, and followers and return false
    const reels = await this.prisma.reel.findMany({
      where,
      take: limit + 1,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: {
        video: {
          select: {
            url: true,
          },
        },
        ...(currentUserId && {
          likes: {
            where: { userId: currentUserId },
            select: { id: true },
            take: 1,
          },
          saves: {
            where: { userId: currentUserId },
            select: { id: true },
            take: 1,
          },
        }),
        business: {
          select: {
            id: true,
            name: true,
            description: true,
            price: true,
            serviceOnSite: true,
            serviceInStudio: true,
            categoryId: true,
            ratingAvg: true,
            ratingCount: true,
            phone: true,
            logo: {
              select: {
                url: true,
              },
            },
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
            _count: {
              select: { followers: true },
            },
            verifications: {
              where: { status: BusinessVerificationStatus.APPROVED },
              select: { id: true },
              take: 1,
            },
            ...(currentUserId && {
              followers: {
                where: { userId: currentUserId },
                select: { id: true },
                take: 1,
              },
            }),
          },
        },
      },
    });

    const hasNextPage = reels.length > limit;
    const items = hasNextPage ? reels.slice(0, limit) : reels;

    const nextCursor = hasNextPage
      ? this.encodeCursor({
          id: items[items.length - 1].id,
          createdAt: items[items.length - 1].createdAt.toISOString(),
        })
      : null;

    return {
      items: items.map((r) => ({
        id: r.id,
        videoUrl: r.video.url,
        thumbnailUrl: r.thumbnailUrl,
        createdAt: r.createdAt,
        likesCount: r.likesCount,
        savesCount: r.savesCount,
        likedByCurrentUser: currentUserId && r.likes?.length > 0,
        savedByCurrentUser: currentUserId && r.saves?.length > 0,
        business: {
          id: r.business.id,
          name: r.business.name,
          description: r.business.description,
          price: r.business.price,
          serviceOnSite: r.business.serviceOnSite,
          serviceInStudio: r.business.serviceInStudio,
          categoryId: r.business.categoryId,
          ratingAvg: r.business.ratingAvg,
          ratingCount: r.business.ratingCount,
          phone: r.business.phone,
          logoUrl: r.business.logo?.url ?? null,
          address: r.business.address,
          followersCount: r.business._count.followers,
          followedBusiness: currentUserId && r.business.followers?.length > 0,
          isVerified: r.business.verifications.length > 0,
        },
      })),
      nextCursor,
      hasNextPage,
    };
  }

  /**
   * Keeps the caller's own business's reels out — by ownership, not by account mode, like the rest
   * of the self-dealing rules (`createOffer`, the needs marketplace). Anonymous viewers see everything.
   */
  private excludeOwnBusiness(currentUserId: string | null): Prisma.BusinessWhereInput {
    return currentUserId ? { ownerUserId: { not: currentUserId } } : {};
  }

  // --------------------------------------------------
  // Cursor helpers
  // --------------------------------------------------

  private encodeCursor(cursor: ReelCursor): string {
    return Buffer.from(JSON.stringify(cursor)).toString('base64url');
  }

  private decodeCursor(cursor: string): ReelCursor {
    return JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  }
}
