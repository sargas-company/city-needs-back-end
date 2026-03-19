import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from 'src/prisma/prisma.service';

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  async reportReel(userId: string, reelId: string, reason?: string) {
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

    try {
      await this.prisma.$transaction([
        this.prisma.reelReport.create({
          data: { reelId, userId, reason },
        }),
        this.prisma.reel.update({
          where: { id: reelId },
          data: { reportsCount: { increment: 1 } },
        }),
      ]);

      return { reported: true };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return { alreadyReported: true };
      }
      throw error;
    }
  }
}
