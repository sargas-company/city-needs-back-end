import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from 'src/prisma/prisma.service';

@Injectable()
export class LikesService {
  constructor(private readonly prisma: PrismaService) {}

  async toggleLike(userId: string, reelId: string) {
    const reel = await this.prisma.reel.findUnique({
      where: { id: reelId },
      include: { business: { select: { status: true } } },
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
