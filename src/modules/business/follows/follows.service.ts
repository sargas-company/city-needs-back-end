import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from 'src/prisma/prisma.service';

@Injectable()
export class FollowsService {
  constructor(private readonly prisma: PrismaService) {}

  async toggleFollow(userId: string, businessId: string) {
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: { status: true },
    });

    if (!business) {
      throw new NotFoundException('Business not found');
    }

    if (business.status !== 'ACTIVE') {
      throw new BadRequestException('Business is not active');
    }

    const existingFollow = await this.prisma.businessFollower.findUnique({
      where: { businessId_userId: { businessId, userId } },
    });

    if (existingFollow) {
      return this.unfollow(userId, businessId);
    }

    return this.follow(userId, businessId);
  }

  private async follow(userId: string, businessId: string) {
    try {
      await this.prisma.businessFollower.create({
        data: { businessId, userId },
      });

      return { followed: true };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return this.unfollow(userId, businessId);
      }
      throw error;
    }
  }

  private async unfollow(userId: string, businessId: string) {
    await this.prisma.businessFollower.delete({
      where: { businessId_userId: { businessId, userId } },
    });

    return { followed: false };
  }
}
