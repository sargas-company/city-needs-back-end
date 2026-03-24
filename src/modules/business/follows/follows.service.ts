import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { FollowSource, FollowAction } from '@prisma/client';
import { PrismaService } from 'src/prisma/prisma.service';

import { ToggleFollowDto } from './dto/toggle-follow.dto';

@Injectable()
export class FollowsService {
  constructor(private readonly prisma: PrismaService) {}

  async toggleFollow(userId: string, businessId: string, dto?: ToggleFollowDto) {
    // Validation before transaction (no DB queries, just input checks)
    if (dto?.source === FollowSource.REEL && !dto?.reelId) {
      throw new BadRequestException('reelId is required when source is REEL');
    }

    if (dto?.reelId && dto?.source !== FollowSource.REEL) {
      throw new BadRequestException('source must be REEL when reelId is provided');
    }

    return this.prisma.$transaction(async (tx) => {
      const business = await tx.business.findUnique({
        where: { id: businessId },
        select: { status: true },
      });

      if (!business) {
        throw new NotFoundException('Business not found');
      }

      if (business.status !== 'ACTIVE') {
        throw new BadRequestException('Business is not active');
      }

      if (dto?.reelId) {
        const reel = await tx.reel.findFirst({
          where: { id: dto.reelId, businessId },
          select: { id: true },
        });
        if (!reel) {
          throw new BadRequestException('Reel does not belong to this business');
        }
      }

      const deleteResult = await tx.businessFollower.deleteMany({
        where: { businessId, userId },
      });

      if (deleteResult.count > 0) {
        // UNFOLLOW
        const previousFollow = await tx.businessFollowEvent.findFirst({
          where: {
            businessId,
            userId,
            action: FollowAction.FOLLOW,
          },
          orderBy: { createdAt: 'desc' },
        });

        await tx.businessFollowEvent.create({
          data: {
            businessId,
            userId,
            action: FollowAction.UNFOLLOW,
            source: previousFollow?.source,
            reelId: previousFollow?.reelId,
          },
        });

        return { followed: false };
      }

      await tx.businessFollower.create({
        data: { businessId, userId, source: dto?.source, reelId: dto?.reelId },
      });

      await tx.businessFollowEvent.create({
        data: {
          businessId,
          userId,
          action: FollowAction.FOLLOW,
          source: dto?.source,
          reelId: dto?.reelId,
        },
      });

      return { followed: true };
    });
  }
}
