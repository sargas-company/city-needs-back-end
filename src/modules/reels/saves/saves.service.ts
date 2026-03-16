import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from 'src/prisma/prisma.service';

@Injectable()
export class SavesService {
  constructor(private readonly prisma: PrismaService) {}

  async toggleSave(userId: string, reelId: string) {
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

    const existingSave = await this.prisma.reelSave.findUnique({
      where: { reelId_userId: { reelId, userId } },
    });

    if (existingSave) {
      return this.unsave(userId, reelId);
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
